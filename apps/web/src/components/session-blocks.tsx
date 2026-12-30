import {
  createContext,
  memo,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { cn } from "cn";
import {
  BellIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  MessageCircleDashedIcon,
  MessagesSquareIcon,
  SquareTerminalIcon,
} from "lucide-react";
import {
  agentMessagePurposes,
  backgroundEnded,
  deliveredMessages,
  errorShown,
  folderName,
  holdsPlace,
  inputPreview,
  isSubagent,
  liveInTools,
  liveLeft,
  liveToolBlock,
  messageTime,
  plainLine,
  sessionRows,
  spanLabel,
  thoughtLabel,
  toolItems,
  toolsPhrase,
  turnLabel,
  useArrivals,
  useInputPictures,
  useSessionLive,
  workPhrase,
} from "@zerolux/chat";
import type {
  Approval,
  ApprovalItem,
  BackgroundCommand,
  ChangedFile,
  DeliveredMessage,
  LiveItem,
  RecordOf,
  SessionBlock,
  SessionEvent,
  SessionRow,
  ToolBlock,
  ToolsRun,
  WorkRow,
} from "@zerolux/chat";
import { MessageText } from "@/components/message-text";
import {
  CommandOutput,
  CommandState,
  SessionCommands,
} from "@/components/background-output";
import {
  Copy,
  Counts,
  Elapsed,
  ExploredCalls,
  SessionAgents,
  SubagentCard,
  ToolBody,
  ToolCall,
  ToolRecord,
} from "@/components/tool-call";
import type { ChatTitle } from "@/components/tool-call";
import { Reveal } from "@/components/reveal";
import { Spinner } from "@/components/ui/spinner";
import { Opened, useDensity, useOpen } from "@/components/density";

/**
 * How far around what is seen a part of the record is drawn whole as it comes near: two
 * screens each way.
 */
const NEAR = "200% 0px 200% 0px";
/** How many of the latest are drawn whole at once: what a view opens on, at its bottom. */
const LATEST_WHOLE = 8;
/**
 * How long a part stays near before it is drawn whole, in ms: one a fast scroll only passes
 * is not drawn for nothing, and the scroll goes on smoothly over its plain words.
 */
const STAYS_NEAR = 120;
/** How long the reader leaves the view alone before it counts as at rest, in ms. */
const RESTS = 200;
/** How far around what is seen the parts are drawn whole while the view rests, in pixels. */
const AHEAD = 10_000;
/**
 * How far from what is seen a part of words drawn whole goes back to its words alone, in
 * pixels: a page holds only so much drawn at once, however long its record, and stays light
 * to scroll and quick to give its memory back.
 */
const FAR = 16_000;
/** How many parts are drawn whole in one frame: the rest wait for the next, and no frame is long. */
const WHOLE_A_FRAME = 2;
const due: (() => void)[] = [];
let drawing = false;
/** Draws whole the parts that are due, a few a frame, in the order they came near. */
function drawWhole(whole: () => void) {
  due.push(whole);
  if (drawing) return;
  drawing = true;
  const frame = () => {
    for (const next of due.splice(0, WHOLE_A_FRAME)) next();
    if (due.length) requestAnimationFrame(frame);
    else drawing = false;
  };
  requestAnimationFrame(frame);
}

/** What a part of the record can be told: one that is its words alone, or one drawn whole. */
type Told =
  | {
      /** Its words alone: it is to be drawn whole. */
      whole: () => void;
      /** It was kept as tall as when it was drawn, and the page is no longer as wide. */
      free?: () => void;
    }
  | {
      /** Drawn whole, and far now: it is its words alone again, kept this tall. */
      rest: (height: number) => void;
    };

/**
 * Which parts of a record are drawn whole, in the view that scrolls them. A part that comes
 * near what is seen and stays there a moment is drawn at once. While the reader leaves the
 * view alone, so are the parts around what is seen, the nearest first, one every other frame:
 * a reader who goes on finds them whole, and what changed size above them did so while
 * nothing moved. Then too, the parts of words that are far by now go back to their words
 * alone, each as tall as it was. `add` returns how a part stops being told.
 */
function nearness(view: HTMLElement | null) {
  const parts = new Map<Element, Told>();
  const staying = new Map<Element, ReturnType<typeof setTimeout>>();
  const observer = new IntersectionObserver(
    (entries) => {
      for (const { target, isIntersecting } of entries) {
        clearTimeout(staying.get(target));
        staying.delete(target);
        if (isIntersecting)
          staying.set(
            target,
            setTimeout(() => draw(target), STAYS_NEAR),
          );
      }
    },
    { root: view, rootMargin: NEAR },
  );
  const forget = (part: Element) => {
    parts.delete(part);
    clearTimeout(staying.get(part));
    staying.delete(part);
    observer.unobserve(part);
  };
  const draw = (part: Element) => {
    const told = parts.get(part);
    if (!told || !("whole" in told)) return;
    forget(part);
    drawWhole(told.whole);
  };
  /** The parts of words drawn whole that are far by now go back to their words alone. */
  const far = (seen: DOMRect) => {
    for (const [part, told] of [...parts]) {
      if (!("rest" in told)) continue;
      const box = part.getBoundingClientRect();
      if (Math.max(seen.top - box.bottom, box.top - seen.bottom) <= FAR)
        continue;
      // A few a frame, as those drawn whole are.
      forget(part);
      drawWhole(() => told.rest(box.height));
    }
  };
  // At rest: the parts around what is seen, the nearest first; those far by now.
  let ahead: Element[] = [];
  let rest: ReturnType<typeof setTimeout> | undefined;
  let frame = 0;
  const around = () => {
    rest = undefined;
    if (!view) return;
    const seen = view.getBoundingClientRect();
    far(seen);
    const near: [number, Element][] = [];
    for (const [part, told] of parts) {
      if (!("whole" in told)) continue;
      const box = part.getBoundingClientRect();
      const away = Math.max(seen.top - box.bottom, box.top - seen.bottom, 0);
      if (away <= AHEAD) near.push([away, part]);
    }
    // None within reach: it is looked at again once the reader has moved, or more came.
    if (!near.length) return;
    // A few at a time: where they are is looked at again as those before them change size.
    ahead = near
      .sort((a, b) => a[0] - b[0])
      .slice(0, 12)
      .map(([, part]) => part);
    step();
  };
  const step = () => {
    const part = ahead.shift();
    if (!part) {
      // More of them may be within reach now.
      if (parts.size && !rest) rest = setTimeout(around, RESTS);
      return;
    }
    if (!parts.has(part)) return step();
    draw(part);
    // The frame between two of them is the reader's.
    frame = requestAnimationFrame(() => (frame = requestAnimationFrame(step)));
  };
  /**
   * The reader moves the view, or may: nothing is drawn ahead until they leave it alone.
   * What they left far behind still goes back to its words alone as they go, twice a
   * second: it changes no size, so nothing moves for it, and the page stays light however
   * long they go on.
   */
  let tidied = 0;
  const moved = () => {
    ahead = [];
    cancelAnimationFrame(frame);
    clearTimeout(rest);
    rest = setTimeout(around, RESTS);
    const now = performance.now();
    if (!view || now - tidied < 500) return;
    tidied = now;
    far(view.getBoundingClientRect());
  };
  const moves = ["wheel", "touchmove", "keydown", "pointerdown"] as const;
  for (const type of moves)
    view?.addEventListener(type, moved, { passive: true });
  // A page of another width wraps its words otherwise: what was kept as tall as it was is
  // as tall as its words again.
  let wide = view?.clientWidth;
  const resized =
    view && typeof ResizeObserver !== "undefined"
      ? new ResizeObserver(() => {
          if (view.clientWidth === wide) return;
          wide = view.clientWidth;
          for (const told of [...parts.values()])
            if ("whole" in told) told.free?.();
        })
      : undefined;
  if (view) resized?.observe(view);
  return {
    add(part: Element, told: Told) {
      parts.set(part, told);
      if ("whole" in told) observer.observe(part);
      if (!rest && !ahead.length) rest = setTimeout(around, RESTS);
      return () => forget(part);
    },
    end() {
      observer.disconnect();
      resized?.disconnect();
      staying.forEach(clearTimeout);
      clearTimeout(rest);
      cancelAnimationFrame(frame);
      for (const type of moves) view?.removeEventListener(type, moved);
    },
  };
}

/** Tells a part of the record what it is to be: one watch for the parts of a list. */
type Nearness = (part: Element, told: Told) => () => void;
const Near = createContext<Nearness | undefined>(undefined);
function useNearness(): Nearness | undefined {
  const watching = useRef<ReturnType<typeof nearness>>(undefined);
  useEffect(() => () => watching.current?.end(), []);
  return useMemo(() => {
    if (typeof IntersectionObserver === "undefined") return undefined;
    return (part, told) => {
      if (!watching.current) {
        // The view that scrolls it: found once, from the first part that asks.
        let view = part.parentElement;
        while (view && !/auto|scroll/.test(getComputedStyle(view).overflowY))
          view = view.parentElement;
        watching.current = nearness(view);
      }
      return watching.current.add(part, told);
    };
  }, []);
}

/**
 * A part of the record far from what is seen is its words alone, as they were written: in
 * the page to be found and selected, as tall as they are, and nearly free to draw. Near
 * what is seen, or around it while the view rests, it is drawn whole. With `rests`, far
 * again it goes back to its words alone, kept as tall as it was drawn: nothing moves for
 * it, and nothing a person did in it is lost, since such a part holds nothing of theirs.
 * The latest parts, and every part where nothing tells what is seen, are whole at once.
 */
function Far({
  whole,
  plain,
  className,
  rests = false,
  children,
}: {
  whole: boolean;
  plain: string;
  className?: string;
  /** Drawn whole it keeps nothing a person chose in it: far again, it can be undrawn. */
  rests?: boolean;
  children: ReactNode;
}) {
  const watch = useContext(Near);
  // Drawn whole; its words alone, as tall as they are; or its words alone, this tall.
  const [state, setState] = useState<"whole" | "plain" | number>(
    whole || !watch ? "whole" : "plain",
  );
  const mark = useRef<HTMLDivElement>(null);
  const drawn = state === "whole";
  const kept = typeof state === "number";
  useEffect(() => {
    if (!watch || !mark.current) return;
    if (drawn)
      return rests ? watch(mark.current, { rest: setState }) : undefined;
    return watch(mark.current, {
      whole: () => setState("whole"),
      free: kept ? () => setState("plain") : undefined,
    });
  }, [drawn, kept, rests, watch]);
  if (drawn)
    return (
      <div ref={mark} className="flex flex-col">
        {children}
      </div>
    );
  return (
    <div
      ref={mark}
      data-far
      style={kept ? { height: state } : undefined}
      className={cn(
        "text-sm break-words whitespace-pre-wrap",
        kept && "overflow-hidden",
        className,
      )}
    >
      {plain}
    </div>
  );
}

/** How something that arrives while you look comes in: chat messages too. */
export const ARRIVE =
  "animate-in fade-in slide-in-from-bottom-1 duration-300 motion-reduce:animate-none";

/**
 * Where what a session produces right now is read. Only the parts that show it read it: a word
 * that streams draws those again, never the whole record above it.
 */
export interface LiveOf {
  sessionId: string;
  read: Parameters<typeof useSessionLive>[1];
  /** The record shown: complete items give way to their events as it grows. */
  events: SessionEvent[];
}
const Live = createContext<LiveOf | undefined>(undefined);

/**
 * A session's work, block by block, the same in the Agent Console and in chats. Tools run
 * one after another read as one list; work that arrives live slides in. How much shows
 * follows the density around it: compact keeps the outcome, detailed opens every step.
 */
export function SessionBlocks({
  blocks,
  commands,
  record,
  chatTitle,
  renderApproval,
  inputActions,
  textActions,
  openSubagent,
  live,
  liveOf,
  openChanges,
  working = false,
  place,
}: {
  blocks: (SessionBlock | ApprovalItem)[];
  /** The session works: what it did last goes on. */
  working?: boolean;
  /** Where in the record a link leads: what holds it is open. */
  place?: number;
  commands?: BackgroundCommand[];
  /** What the session's tools are printing now, each in the block of the tool it is `within`. */
  live?: LiveItem[];
  /** Where that is read instead: by the runs whose tools still run, not by all of this. */
  liveOf?: LiveOf;
  /** Where they are read from: a tool's output a page carried cut is read whole there. */
  record?: RecordOf;
  /** How a chat is named: inputs say which chat they came from, ZeroLux tools where they wrote. */
  chatTitle?: ChatTitle;
  /** A request of the session, drawn where it was made: open while pending, a receipt after. */
  renderApproval?: (approval: Approval) => ReactNode;
  /** What the owner can do from one of the session's inputs, under it. */
  inputActions?: (input: InputBlock) => ReactNode;
  /** What can be done with the agent's words, under them: hearing them in its voice. */
  textActions?: (text: TextBlock) => ReactNode;
  /** Opens the work of the subagent a tool call started, where there is one to open. */
  openSubagent?: (tool: ToolBlock) => (() => void) | undefined;
  /** Opens what the session changed, from the files a turn did. */
  openChanges?: () => void;
}) {
  const fresh = useArrivals(blocks);
  const density = useDensity();
  const nearness = useNearness();
  const opened = useRef<Opened>(undefined);
  opened.current ??= new Map();
  const rows = useMemo(
    () => sessionRows(blocks, density, working),
    [blocks, density, working],
  );
  // Whole at once: everything where there is no page to scroll, else the latest ones.
  const wholeFrom =
    typeof window === "undefined" ? 0 : rows.length - LATEST_WHOLE;
  const draw = (run: SessionRow<SessionBlock | ApprovalItem>, at: number) => {
    const whole = at >= wholeFrom;
    const parts = { chatTitle, inputActions, textActions, openSubagent };
    return (
      <div
        key={run.key}
        // Where in the record it comes from, for a link to that point.
        data-at={
          run.kind === "work" || run.kind === "changes"
            ? undefined
            : run.key.split(".")[0]
        }
        className={cn("flex flex-col", fresh.has(run.key) && ARRIVE)}
      >
        {run.kind === "work" ? (
          <Work
            work={run}
            place={place}
            draw={(step) => draw(step, rows.length)}
            fresh={fresh}
            chatTitle={chatTitle}
            live={live}
          />
        ) : run.kind === "changes" ? (
          <ChangedFiles files={run.files} open={openChanges} />
        ) : run.kind === "tools" ? (
          liveOf && run.tools.some((tool) => !tool.result && !tool.stopped) ? (
            <LiveToolRun run={run} fresh={fresh} chatTitle={chatTitle} />
          ) : (
            <Far
              whole={whole || !!live?.length}
              plain={toolsPhrase(run.tools)}
              className="font-mono text-[12px] text-muted-foreground"
            >
              <ToolRun
                run={run}
                fresh={fresh}
                chatTitle={chatTitle}
                live={live}
              />
            </Far>
          )
        ) : run.kind === "approval" ? (
          renderApproval?.(run.approval)
        ) : run.kind === "text" || run.kind === "thinking" ? (
          <Far
            whole={whole}
            plain={run.text}
            className={run.kind === "thinking" ? "text-muted-foreground" : ""}
            // A thought may be open as its reader left it: it stays drawn. So do the latest
            // words, where a reader comes back to: they are there whole.
            rests={run.kind === "text" && !whole}
          >
            <Block block={run} {...parts} />
          </Far>
        ) : (
          <Block block={run} {...parts} />
        )}
      </div>
    );
  };
  return (
    <Near.Provider value={nearness}>
      <Live.Provider value={liveOf}>
        <ToolRecord.Provider value={record}>
          <SessionCommands.Provider value={commands}>
            <Opened.Provider value={opened.current}>
              {rows.map(draw)}
            </Opened.Provider>
          </SessionCommands.Provider>
        </ToolRecord.Provider>
      </Live.Provider>
    </Near.Provider>
  );
}

type AnyWork = WorkRow<SessionBlock | ApprovalItem>;
interface WorkProps {
  work: AnyWork;
  /** Where a link leads: it is open when that is in it. */
  place?: number;
  /** What it opens on that is no tool of its own, drawn as it stands anywhere else. */
  draw: (step: AnyWork["steps"][number]) => ReactNode;
  fresh: Set<string>;
  chatTitle?: ChatTitle;
  live?: LiveItem[];
}

/** Work that goes on reads what its tools print now; what is over reads nothing. */
function Work(props: WorkProps) {
  const of = useContext(Live);
  return of && props.work.active ? (
    <LiveWork {...props} of={of} />
  ) : (
    <WorkLine {...props} />
  );
}
function LiveWork({ of, ...props }: WorkProps & { of: LiveOf }) {
  const live = useSessionLive(of.sessionId, of.read, of.events);
  return <WorkLine {...props} live={live} />;
}

/**
 * Work as one line: what is done now while it goes on, then all that was done, with the lines
 * it changed and how much of it failed. It opens on its steps in one card, or, for a turn that
 * ended, on its words with the work between them.
 */
function WorkLine({ work, place, draw, fresh, chatTitle, live }: WorkProps) {
  const agents = useContext(SessionAgents);
  const said = useMemo(
    () => workPhrase(work, live, chatTitle, agents?.name),
    [work, live, chatTitle, agents],
  );
  const { turn, steps, tools } = work;
  // A turn of one stretch of work opens on its steps: there are no words between them.
  const only = turn && steps.length === 1 && steps[0]!.kind === "work";
  const inner = only ? (steps[0] as AnyWork) : work;
  return (
    <Fold
      id={work.key}
      holds={steps.map((step) => step.key)}
      running={place !== undefined && holdsPlace(work, place)}
      trigger={
        <span className="flex min-w-0 items-baseline gap-2 text-[13px] text-faint transition-colors group-hover/fold:text-muted-foreground">
          {turn && <span className="shrink-0">{turnLabel(turn)}</span>}
          <span
            className={cn(
              said.subject ? "shrink-0" : "min-w-0 truncate",
              said.running && "sweep",
            )}
          >
            {said.verb}
          </span>
          {said.subject && (
            <span className="min-w-0 truncate font-mono text-[12px]">
              {said.subject}
            </span>
          )}
          <span className="flex shrink-0 items-baseline gap-3 font-mono text-[11.5px]">
            {!turn && (said.added > 0 || said.removed > 0) && (
              <span className="flex gap-1.5">
                <Counts added={said.added} removed={said.removed} />
              </span>
            )}
            {said.failed > 0 && (
              <span className="text-destructive">{said.failed} failed</span>
            )}
            {said.running && said.tool && <Elapsed tool={said.tool} />}
            {said.running && tools.length > 1 && (
              <span>{tools.length} steps</span>
            )}
          </span>
        </span>
      }
    >
      {turn && !only ? (
        <div className="mt-2 mb-1 ml-1.5 flex flex-col gap-2.5 border-l pl-4">
          {steps.map(draw)}
        </div>
      ) : (
        <WorkCard
          work={inner}
          draw={draw}
          fresh={fresh}
          chatTitle={chatTitle}
          live={live}
        />
      )}
    </Fold>
  );
}

/** The steps of one stretch of work, each a row of one card: its tools, and what came between. */
function WorkCard({
  work: { steps, tools, active },
  draw,
  fresh,
  chatTitle,
  live = [],
}: Omit<WorkProps, "place">) {
  // One tool alone opens on what it was given and gave back: its line is already said.
  if (steps.length === 1 && tools.length === 1 && !isSubagent(tools[0]!))
    return (
      <div className="mt-1.5 rounded-xl bg-card px-3 py-2.5 text-sm ring-1 ring-border/70">
        <ToolBody
          tool={tools[0]!}
          chatTitle={chatTitle}
          live={live.find((item) => item.id === tools[0]!.id)}
        />
      </div>
    );
  const printing = active
    ? live.filter((item) => item.kind === "output" && !item.within)
    : [];
  return (
    <div className="mt-1.5 divide-y divide-border/60 overflow-hidden rounded-xl bg-card text-sm ring-1 ring-border/70">
      {steps.map((step) =>
        step.kind === "tools" ? (
          <ToolRows
            key={step.key}
            tools={step.tools}
            fresh={fresh}
            chatTitle={chatTitle}
            live={live}
            alone={tools.length === 1}
          />
        ) : step.kind === "thinking" ? (
          <ThoughtRow key={step.key} block={step} />
        ) : (
          <div key={step.key} className="px-3 py-2">
            {draw(step)}
          </div>
        ),
      )}
      {printing.map((item) => (
        <div key={`live:${item.id}`} className={ARRIVE}>
          <ToolCall
            tool={liveToolBlock(item)}
            chatTitle={chatTitle}
            live={item}
          />
        </div>
      ))}
    </div>
  );
}

/** A thought among the steps of a card: how long, its first line, and all of it once opened. */
function ThoughtRow({
  block,
}: {
  block: Extract<SessionBlock, { kind: "thinking" }>;
}) {
  const [open, setOpen] = useOpen(false, block.key);
  const panel = useId();
  return (
    <div data-at={block.key.split(".")[0]}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panel}
        onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-faint transition-colors outline-none hover:bg-accent/50 focus-visible:bg-accent/50"
      >
        <span className="flex size-4 shrink-0 items-center justify-center">
          <MessageCircleDashedIcon aria-hidden className="size-3.5" />
        </span>
        <span className="shrink-0 text-[13px]">{thoughtLabel(block)}</span>
        {!open && (
          <span className="min-w-0 truncate text-[12.5px] italic">
            {block.text.trim().split("\n")[0]}
          </span>
        )}
      </button>
      <Reveal open={open} id={panel}>
        <p className="border-t px-3 py-2.5 text-[13px] whitespace-pre-wrap text-muted-foreground">
          {block.text}
        </p>
      </Reveal>
    </div>
  );
}

/** The files a turn changed, each with its lines: they open what the session changed. */
function ChangedFiles({
  files,
  open,
}: {
  files: ChangedFile[];
  open?: () => void;
}) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {files.slice(0, 8).map(({ path, added, removed }) => (
        <button
          key={path}
          type="button"
          title={path}
          onClick={open}
          className="flex h-7 max-w-64 items-center gap-2 rounded-lg px-2.5 text-[12.5px] ring-1 ring-border transition-colors hover:bg-accent"
        >
          <span className="truncate">{folderName(path)}</span>
          <span className="shrink-0 font-mono text-[11.5px]">
            <span className="text-success">+{added}</span>{" "}
            <span className="text-destructive">−{removed}</span>
          </span>
        </button>
      ))}
      {files.length > 8 && (
        <button
          type="button"
          onClick={open}
          className="h-7 rounded-lg px-2 text-[12.5px] text-faint hover:text-foreground"
        >
          {files.length - 8} more
        </button>
      )}
    </div>
  );
}

/** A run of tools one of which still runs: it reads what that one prints now. */
function LiveToolRun(props: {
  run: ToolsRun;
  fresh: Set<string>;
  chatTitle?: ChatTitle;
}) {
  const of = useContext(Live)!;
  const live = useSessionLive(of.sessionId, of.read, of.events);
  return <ToolRun {...props} live={live} />;
}

/**
 * What the session is producing right now that no run of its recorded tools shows, after its
 * recorded work; `none` while it produces nothing. `changed` is told before what came is
 * painted, for the view to follow it or keep its reader's place.
 */
export function LiveTail({
  of,
  blocks,
  working,
  none,
  changed,
}: {
  of: LiveOf;
  blocks: (SessionBlock | ApprovalItem)[];
  working: boolean;
  none?: ReactNode;
  changed?: () => void;
}) {
  const live = useSessionLive(of.sessionId, of.read, of.events);
  const density = useDensity();
  const rows = useMemo(
    () => sessionRows(blocks, density, working),
    [blocks, density, working],
  );
  useLayoutEffect(() => changed?.(), [changed, live]);
  return live.length ? <LiveItems items={liveLeft(rows, live)} /> : none;
}

/** Tools run one after another, in one card. */
function ToolRun({ run, ...props }: { run: ToolsRun } & ToolRowsProps) {
  return (
    <div className="divide-y divide-border/60 overflow-hidden rounded-xl bg-card text-sm ring-1 ring-border/70">
      <ToolRows tools={run.tools} {...props} />
    </div>
  );
}

interface ToolRowsProps {
  fresh: Set<string>;
  chatTitle?: ChatTitle;
  live?: LiveItem[];
  /** The only one where it stands: opened, there is nothing else to see. */
  alone?: boolean;
}

/**
 * Tools as the rows of a card. What a tool prints now shows in its row; what a tool runs that
 * the record does not name, in a row of its own at the end, named as that tool.
 */
function ToolRows({
  tools,
  fresh,
  chatTitle,
  live = [],
  alone,
}: { tools: ToolBlock[] } & ToolRowsProps) {
  const items = toolItems(tools);
  const { own, rows } = liveInTools(
    tools,
    live,
    new Set(
      items.flatMap((item) =>
        item.kind === "explored" ? item.tools.map((tool) => tool.id) : [],
      ),
    ),
  );
  return (
    <>
      {items.map((item) => (
        <div
          key={item.key}
          data-at={item.key.split(".")[0]}
          className={cn(fresh.has(item.key) && ARRIVE)}
        >
          {item.kind === "explored" ? (
            <ExploredCalls tools={item.tools} chatTitle={chatTitle} />
          ) : (
            <ToolCall
              tool={item}
              chatTitle={chatTitle}
              live={own.get(item.id)}
              shown={alone}
            />
          )}
        </div>
      ))}
      {rows.map(({ item, tool }) => (
        <div key={`live:${item.id}`} className={ARRIVE}>
          <ToolCall tool={tool} chatTitle={chatTitle} live={item} />
        </div>
      ))}
    </>
  );
}

/** A line that opens on what it holds, sliding open and closed. */
function Fold({
  id,
  holds,
  trigger,
  className,
  running,
  children,
}: {
  /** What it is, for it to stay as its reader left it wherever it is drawn next. */
  id?: string;
  /** What stood on its own before it was in this. */
  holds?: string[];
  trigger: ReactNode;
  className?: string;
  /** What it holds is to be seen now: open until closed. */
  running?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useOpen(running, id, holds);
  const panel = useId();
  return (
    <div className={className}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panel}
        onClick={() => setOpen(!open)}
        className="group/fold flex w-full min-w-0 items-baseline gap-2 text-left"
      >
        <ChevronRightIcon
          aria-hidden
          className="size-3 shrink-0 translate-y-0.5 text-faint transition-transform group-aria-expanded/fold:rotate-90 motion-reduce:transition-none"
        />
        {trigger}
      </button>
      <Reveal open={open} id={panel}>
        {children}
      </Reveal>
    </div>
  );
}

/** An input of the session's: the owner's words, or a chat's message it was given. */
export type InputBlock = Extract<SessionBlock, { kind: "input" }>;
/** The agent's own words in the session. */
type TextBlock = Extract<SessionBlock, { kind: "text" }>;

/** What shows under a message when it is pointed at, or always where nothing points. */
export const ON_POINT =
  "opacity-0 transition-opacity group-hover/message:opacity-100 focus-within:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100";

/**
 * When the harness recorded it: the hour today, the day before that; the whole date on hover.
 * Written once per message: a page of earlier work does not write every time shown again.
 */
const Stamp = memo(function Stamp({ time }: { time: string | null }) {
  const at = time ? Date.parse(time) : NaN;
  if (Number.isNaN(at)) return null;
  return (
    <time
      dateTime={time!}
      title={new Date(at).toLocaleString()}
      className="shrink-0 text-[12px] text-faint tabular-nums"
    >
      {messageTime(at)}
    </time>
  );
});

/** Under a message: when it was written, its copy, and what else can be done with it. */
function MessageBar({
  time,
  text,
  end,
  children,
}: {
  time: string | null;
  text: string;
  /** Under words given to the session, on their side. */
  end?: boolean;
  children?: ReactNode;
}) {
  return (
    <div
      className={cn(
        // Over the gap below, only while its words are pointed at: it takes no room of its own.
        "relative z-10 -mb-6 flex h-6 w-fit items-center gap-1 bg-background opacity-0 transition-opacity group-focus-within/message:opacity-100 group-hover/message:opacity-100 pointer-coarse:mb-0 pointer-coarse:opacity-100",
        end && "self-end",
      )}
    >
      <Stamp time={time} />
      <Copy
        text={text}
        className="group-hover/message:opacity-100 pointer-coarse:opacity-100"
      />
      {children}
    </div>
  );
}

/** Only visible pictured inputs fetch their native image blocks. */
function RecordedPictures({ block }: { block: InputBlock }) {
  const target = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const el = target.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        setVisible(true);
        observer.disconnect();
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const pics = useInputPictures(useContext(ToolRecord), block.at, visible);
  return (
    <div ref={target} className="flex flex-wrap gap-1">
      {pics.length ? (
        pics.map((pic, i) => (
          <img
            key={i}
            alt={`Image ${i + 1}`}
            src={`data:${pic.media_type};base64,${pic.data}`}
            className="max-h-36 max-w-full rounded-md object-contain"
          />
        ))
      ) : (
        <span className="text-xs text-muted-foreground">
          {block.images} {block.images === 1 ? "image" : "images"}
        </span>
      )}
    </div>
  );
}

/** Who wrote a chat's message, and the chat it came from, which opens where one can read it. */
function Delivered({
  message,
  chatTitle,
}: {
  message: DeliveredMessage;
  chatTitle?: ChatTitle;
}) {
  const title = chatTitle?.(message.chat);
  return (
    <span className="flex flex-wrap items-baseline gap-x-1.5">
      <strong className={cn("text-[12px]", "font-medium text-foreground")}>
        {message.author}
      </strong>
      <span>
        in{" "}
        {title ? (
          <Link
            to={`/chats/${message.chat}`}
            className="underline-offset-2 outline-none hover:text-foreground hover:underline focus-visible:underline"
          >
            {title}
          </Link>
        ) : (
          message.title
        )}
      </span>
    </span>
  );
}

/** Words given to the session, with what goes under them. */
export function InputBubble({
  text,
  from,
  command,
  pictures,
  children,
}: {
  text: string;
  pictures?: ReactNode;
  /** Where they came from: a chat, or who wrote them in which chat. */
  from?: ReactNode;
  /** A command to the harness, as `/compact`: written as in a terminal. */
  command?: boolean;
  children?: ReactNode;
}) {
  // A long one shows its beginning; all of it when asked.
  const preview = inputPreview(text);
  const [whole, setWhole] = useState(false);
  return (
    <div className="group/message flex flex-col items-end gap-1">
      <div className="max-w-[min(36rem,82%)] rounded-2xl rounded-br-md bg-accent px-4 py-2.5">
        {pictures}
        {from && <div className="mb-1 text-[11px] text-faint">{from}</div>}
        <p
          className={cn(
            "text-[length:var(--reading,14px)] leading-[1.55] whitespace-pre-wrap break-words",
            command && "font-mono text-[13px]",
          )}
        >
          {preview && !whole ? `${preview.shown}…` : text}
        </p>
        {preview && (
          <button
            type="button"
            aria-expanded={whole}
            onClick={() => setWhole(!whole)}
            className="mt-1.5 text-[12px] text-muted-foreground underline-offset-2 outline-none hover:text-foreground hover:underline focus-visible:underline"
          >
            {whole
              ? "Show less"
              : preview.more
                ? `Show all · ${preview.more.toLocaleString()} more lines`
                : "Show all"}
          </button>
        )}
      </div>
      {children}
    </div>
  );
}

/** Keep the recorded tail for a session whose command is no longer available. */
function EndedCommand({
  ended,
  time,
}: {
  ended: NonNullable<ReturnType<typeof backgroundEnded>>;
  time: string | null;
}) {
  const command = useContext(SessionCommands)?.find(
    (one) => one.id === ended.id,
  );
  return (
    <Fold
      className="self-stretch rounded-md border bg-card px-3 py-2 text-[12.5px] text-muted-foreground"
      trigger={
        <>
          <SquareTerminalIcon
            aria-hidden
            className="size-3.5 shrink-0 self-center"
          />
          <span className="shrink-0">Background command</span>
          <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-foreground/80">
            {ended.command.split("\n")[0]}
          </span>
          <span
            className={cn(
              "shrink-0 text-[12px]",
              ended.exit ? "text-destructive" : "text-faint",
            )}
          >
            {command ? (
              <CommandState command={command} />
            ) : (
              <>
                {ended.exit === null ? "ended" : `exit ${ended.exit}`} ·{" "}
                {spanLabel(ended.seconds * 1000)}
              </>
            )}
          </span>
          <Stamp time={time} />
        </>
      }
    >
      <div className="mt-2 flex flex-col gap-1 border-t pt-2">
        <pre className="max-h-60 overflow-auto font-mono text-[12px] leading-relaxed whitespace-pre-wrap text-muted-foreground">
          {`$ ${ended.command}${command ? "" : `\n${ended.output}`}`.trimEnd()}
        </pre>
        {command && <CommandOutput command={command} fallback={ended.output} />}
      </div>
    </Fold>
  );
}

function Block({
  block,
  chatTitle,
  inputActions,
  textActions,
  openSubagent,
}: {
  block: SessionBlock;
  chatTitle?: ChatTitle;
  inputActions?: (input: InputBlock) => ReactNode;
  textActions?: (text: TextBlock) => ReactNode;
  openSubagent?: (tool: ToolBlock) => (() => void) | undefined;
}) {
  switch (block.kind) {
    case "input": {
      const pictures = block.images ? (
        <RecordedPictures block={block} />
      ) : undefined;
      // A chat's messages: each by its author and from its chat, which it opens.
      const delivered = block.chat ? deliveredMessages(block.text) : undefined;
      if (delivered)
        return (
          <div className="flex flex-col gap-2">
            {delivered.map((message, i) => (
              <InputBubble
                key={i}
                text={message.text}
                pictures={i === 0 && pictures}
                from={<Delivered message={message} chatTitle={chatTitle} />}
              >
                <MessageBar time={block.time} text={message.text} end>
                  {i === delivered.length - 1 && inputActions?.(block)}
                </MessageBar>
              </InputBubble>
            ))}
          </div>
        );
      return (
        <InputBubble
          text={block.text}
          pictures={pictures}
          from={
            block.chat &&
            chatTitle && (
              <span className="font-mono">
                From {chatTitle(block.chat) ?? "a chat"}
              </span>
            )
          }
        >
          <MessageBar time={block.time} text={block.text} end>
            {inputActions?.(block)}
          </MessageBar>
        </InputBubble>
      );
    }
    case "command":
      return (
        <InputBubble text={block.text} command>
          <MessageBar time={block.time} text={block.text} end />
        </InputBubble>
      );
    case "text":
      return (
        <div className="group/message flex flex-col gap-1">
          <MessageText text={block.text} />
          <MessageBar time={block.time} text={block.text}>
            {textActions?.(block)}
          </MessageBar>
        </div>
      );
    case "thinking":
      return (
        <Fold
          className="text-sm text-muted-foreground"
          trigger={
            // Its first line says what the reasoning is about; opened, all of it.
            <>
              <span className="shrink-0 font-mono text-[12px] text-faint transition-colors group-hover/fold:text-muted-foreground">
                {thoughtLabel(block)}
              </span>
              <span className="min-w-0 truncate text-[12.5px] text-faint italic group-aria-expanded/fold:invisible">
                {block.text.trim().split("\n")[0]}
              </span>
            </>
          }
        >
          <p className="mt-1.5 ml-1.5 border-l pl-3.5 whitespace-pre-wrap">
            {block.text}
          </p>
        </Fold>
      );
    case "tool":
      return isSubagent(block) ? (
        <SubagentCard
          tool={block}
          chatTitle={chatTitle}
          openWork={openSubagent?.(block)}
        />
      ) : (
        <ToolCall tool={block} chatTitle={chatTitle} />
      );
    case "turn":
      return <p className="text-[13px] text-faint">{turnLabel(block)}</p>;
    case "error":
      return <ErrorBlock block={block} />;
    case "notice": {
      // A background command that ended: the command, how it ended, and what it printed.
      const ended = backgroundEnded(block.text);
      if (ended) return <EndedCommand ended={ended} time={block.time} />;
      // One with more to say opens to it.
      const [first = "", ...rest] = block.text.split("\n");
      const more = rest.join("\n").trim();
      return more ? (
        <Fold
          className="self-stretch rounded-md border bg-card px-3 py-2 text-[12.5px] text-muted-foreground"
          trigger={
            <>
              <BellIcon aria-hidden className="size-3.5 shrink-0 self-center" />
              <span className="min-w-0 flex-1 truncate">{first}</span>
              <Stamp time={block.time} />
            </>
          }
        >
          <div className="mt-2 border-t pt-2">
            <MessageText text={more} />
          </div>
        </Fold>
      ) : (
        <p className="flex items-start gap-2 self-start rounded-md border bg-card px-3 py-2 text-[12.5px] text-muted-foreground">
          <BellIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          <span className="min-w-0 flex-1">{block.text}</span>
          <Stamp time={block.time} />
        </p>
      );
    }
    case "agent_message":
      return <AgentMessage block={block} />;
    case "compacted":
      return (
        <Fold
          className="text-sm"
          trigger={
            <span className="text-[12px] text-faint">Context compacted</span>
          }
        >
          {block.summary && (
            <p className="mt-1.5 ml-1.5 border-l pl-3.5 whitespace-pre-wrap text-muted-foreground">
              {block.summary}
            </p>
          )}
        </Fold>
      );
  }
}

/**
 * What went wrong, in its sentence. All the harness said of it stays closed, to open and to
 * copy: a stack trace is never on the page by itself.
 */
function ErrorBlock({
  block,
}: {
  block: Extract<SessionBlock, { kind: "error" }>;
}) {
  const { summary, details } = errorShown(block);
  const [open, setOpen] = useState(false);
  const panel = useId();
  return (
    <div className="text-[length:var(--reading,14px)] leading-[1.6] text-destructive">
      <div className="flex items-start gap-2">
        <CircleAlertIcon aria-hidden className="mt-1 size-4 shrink-0" />
        <p className="min-w-0 flex-1 break-words">{summary}</p>
        {details && (
          <button
            type="button"
            aria-expanded={open}
            aria-controls={panel}
            onClick={() => setOpen(!open)}
            className="group/fold flex shrink-0 items-center gap-1 text-[12px] leading-5 opacity-80 outline-none hover:opacity-100 focus-visible:underline"
          >
            Details
            <ChevronRightIcon
              aria-hidden
              className="size-3 transition-transform group-aria-expanded/fold:rotate-90 motion-reduce:transition-none"
            />
          </button>
        )}
      </div>
      {details && (
        <Reveal open={open} id={panel}>
          <div className="group/terminal relative mt-2 border-t border-destructive/20 pt-2">
            <pre className="max-h-60 overflow-auto pr-7 font-mono text-[12px] leading-relaxed break-words whitespace-pre-wrap text-foreground/80">
              {details}
            </pre>
            <Copy
              text={details}
              className="absolute top-2 right-0 pointer-coarse:opacity-100"
            />
          </div>
        </Reveal>
      )}
    </div>
  );
}

/**
 * A message between the harness's own agents: from whom to whom, by name where the session
 * knows them, what it is (a task, a message, an answer), and its words when they can be read.
 */
function AgentMessage({
  block,
}: {
  block: Extract<SessionBlock, { kind: "agent_message" }>;
}) {
  const agents = useContext(SessionAgents);
  const who = (path: string) => agents?.name(path) ?? path;
  const head = (
    <>
      <MessagesSquareIcon
        aria-hidden
        className="size-3 shrink-0 self-center text-faint"
      />
      <span className="min-w-0 truncate font-mono text-[11px] text-faint">
        {`${who(block.from)} → ${who(block.to)}`}
      </span>
      {block.purpose && (
        <span className="shrink-0 text-[12.5px] text-faint">
          {agentMessagePurposes[block.purpose] ??
            block.purpose.replaceAll("_", " ")}
        </span>
      )}
    </>
  );
  if (!block.text)
    return (
      <p className="flex items-baseline gap-2">
        {head}
        <span className="text-[12.5px] text-faint">Encrypted</span>
      </p>
    );
  return (
    <Fold
      className="text-sm"
      trigger={
        <>
          {head}
          <span className="min-w-0 truncate text-[12.5px] text-muted-foreground group-aria-expanded/fold:invisible">
            {plainLine(block.text)}
          </span>
        </>
      }
    >
      <div className="mt-1.5 ml-1.5 border-l pl-3.5">
        <MessageText text={block.text} />
      </div>
    </Fold>
  );
}

/** The session's context being summarized now, whoever started it: at the end of its stream. */
export function Compacting() {
  return (
    <p
      role="status"
      className={cn("flex items-center gap-2 text-[12px] text-faint", ARRIVE)}
    >
      <Spinner aria-hidden className="size-3" />
      Compacting context…
    </p>
  );
}

const NONE = new Set<string>();
/** Tools that run and are not recorded yet, as the line of work they will be in. */
const liveWork = (items: LiveItem[]): AnyWork => {
  const tools = items.map(liveToolBlock);
  const key = `live:${items[0]!.id}`;
  return {
    kind: "work",
    key,
    steps: [{ kind: "tools", key, tools }],
    tools,
    active: true,
  };
};

/**
 * What the session is producing right now, after its recorded work: the agent's words as they
 * come, its reasoning, and the tools running that the record does not show yet, each named as
 * its block will be. Each gives way to its block once recorded.
 */
export function LiveItems({ items }: { items: LiveItem[] }) {
  const density = useDensity();
  // Tools that run one after another make one card, as recorded ones do.
  const runs: (LiveItem | LiveItem[])[] = [];
  for (const item of items) {
    const last = runs.at(-1);
    if (item.kind !== "output") runs.push(item);
    else if (Array.isArray(last)) last.push(item);
    else runs.push([item]);
  }
  return runs.map((item) =>
    Array.isArray(item) && density === "compact" ? (
      <WorkLine
        key={`live:${item[0]!.id}`}
        work={liveWork(item)}
        draw={() => null}
        fresh={NONE}
        live={item}
      />
    ) : Array.isArray(item) ? (
      <div
        key={`live:${item[0]!.id}`}
        className={cn(
          "divide-y divide-border/60 overflow-hidden rounded-xl bg-card text-sm ring-1 ring-border/70",
          ARRIVE,
        )}
      >
        {item.map((output) => (
          <ToolCall
            key={output.id}
            tool={liveToolBlock(output)}
            live={output}
          />
        ))}
      </div>
    ) : item.kind === "text" ? (
      <div key={item.id} className={cn("flex flex-col", ARRIVE)}>
        <MessageText text={item.text} />
      </div>
    ) : (
      density !== "compact" && (
        <div key={item.id} className={cn("flex flex-col gap-1", ARRIVE)}>
          <span className="sweep font-mono text-[12px] text-faint">
            Thinking
          </span>
          <p className="ml-1.5 border-l pl-3.5 text-sm whitespace-pre-wrap text-muted-foreground italic">
            {item.text}
          </p>
        </div>
      )
    ),
  );
}
