import { memo, useContext, useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { cn } from "cn";
import {
  BellIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  MessagesSquareIcon,
  SquareTerminalIcon,
} from "lucide-react";
import {
  agentMessagePurposes,
  backgroundEnded,
  blockRuns,
  deliveredMessages,
  errorShown,
  inputPreview,
  isSubagent,
  liveInTools,
  liveToolBlock,
  messageTime,
  plainLine,
  spanLabel,
  thoughtLabel,
  toolItems,
  toolsPhrase,
  turnLabel,
  useArrivals,
  useInputPictures,
} from "@zerolux/chat";
import type {
  Approval,
  ApprovalItem,
  DeliveredMessage,
  LiveItem,
  RecordOf,
  SessionBlock,
  ToolBlock,
  ToolsRun,
} from "@zerolux/chat";
import { MessageText } from "@/components/message-text";
import {
  Copy,
  ExploredCalls,
  SessionAgents,
  SubagentCard,
  ToolCall,
  ToolRecord,
} from "@/components/tool-call";
import type { ChatTitle } from "@/components/tool-call";
import { Reveal } from "@/components/reveal";
import { Spinner } from "@/components/ui/spinner";
import { useDensity, useOpen } from "@/components/density";

/** How something that arrives while you look comes in: chat messages too. */
export const ARRIVE =
  "animate-in fade-in slide-in-from-bottom-1 duration-300 motion-reduce:animate-none";

/**
 * A session's work, block by block, the same in the Agent Console and in chats. Tools run
 * one after another read as one list; work that arrives live slides in. How much shows
 * follows the density around it: compact keeps the outcome, detailed opens every step.
 */
export function SessionBlocks({
  blocks,
  record,
  chatTitle,
  renderApproval,
  inputActions,
  textActions,
  openSubagent,
  live,
}: {
  blocks: (SessionBlock | ApprovalItem)[];
  /** What the session's tools are printing now, each in the block of the tool it is `within`. */
  live?: LiveItem[];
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
}) {
  const fresh = useArrivals(blocks);
  const density = useDensity();
  const runs = blockRuns(blocks).map((run) => {
    if (density === "compact" && run.kind === "thinking") return null;
    return (
      <div
        key={run.key}
        // Where in the record it comes from, for a link to that point.
        data-at={run.key.split(".")[0]}
        className={cn("flex flex-col", fresh.has(run.key) && ARRIVE)}
      >
        {run.kind === "tools" ? (
          <ToolRun run={run} fresh={fresh} chatTitle={chatTitle} live={live} />
        ) : run.kind === "approval" ? (
          renderApproval?.(run.approval)
        ) : (
          <Block
            block={run}
            chatTitle={chatTitle}
            inputActions={inputActions}
            textActions={textActions}
            openSubagent={openSubagent}
          />
        )}
      </div>
    );
  });
  return <ToolRecord.Provider value={record}>{runs}</ToolRecord.Provider>;
}

/**
 * Tools run one after another: one card, or in compact density one line that opens on it.
 * What a tool prints now shows in its row; what a tool runs that the record does not name,
 * in a row of its own at the end, named as that tool.
 */
function ToolRun({
  run,
  fresh,
  chatTitle,
  live = [],
}: {
  run: ToolsRun;
  fresh: Set<string>;
  chatTitle?: ChatTitle;
  live?: LiveItem[];
}) {
  const items = toolItems(run.tools);
  const { own, rows } = liveInTools(
    run.tools,
    live,
    new Set(
      items.flatMap((item) =>
        item.kind === "explored" ? item.tools.map((tool) => tool.id) : [],
      ),
    ),
  );
  const card = (
    <div className="divide-y overflow-hidden rounded-md border bg-card text-sm">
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
            />
          )}
        </div>
      ))}
      {rows.map(({ item, tool }) => (
        <div key={`live:${item.id}`} className={ARRIVE}>
          <ToolCall tool={tool} chatTitle={chatTitle} live={item} />
        </div>
      ))}
    </div>
  );
  if (useDensity() !== "compact") return card;
  const running = run.tools.some((tool) => !tool.result && !tool.stopped);
  return (
    <Fold
      running={own.size + rows.length > 0}
      trigger={
        <span
          className={cn(
            "min-w-0 truncate font-mono text-[12px] text-faint transition-colors group-hover/fold:text-muted-foreground",
            running && "sweep",
          )}
        >
          {toolsPhrase(run.tools)}
        </span>
      }
    >
      <div className="mt-1.5">{card}</div>
    </Fold>
  );
}

/** A line that opens on what it holds, sliding open and closed. */
function Fold({
  trigger,
  className,
  running,
  children,
}: {
  trigger: ReactNode;
  className?: string;
  /** What it holds shows what runs now: open until closed. */
  running?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useOpen(running);
  const panel = useId();
  return (
    <div className={className}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panel}
        onClick={() => setOpen(!open)}
        className="group/fold flex w-full min-w-0 items-baseline gap-2 text-left outline-none"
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
export type TextBlock = Extract<SessionBlock, { kind: "text" }>;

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
      className="shrink-0 font-mono text-[11px] text-faint"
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
        "flex flex-wrap items-center gap-1 self-stretch",
        end && "justify-end",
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
      <strong
        className={cn(
          "text-[12px]",
          message.peer
            ? "font-mono font-medium text-agent-foreground"
            : "font-semibold text-foreground",
        )}
      >
        {message.author}
      </strong>
      <span className="font-mono">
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
      <div className="max-w-[min(40rem,85%)] rounded-md rounded-br-xs border border-human/25 bg-human/10 px-3.5 py-2">
        {pictures}
        {from && <div className="mb-1 text-[11px] text-faint">{from}</div>}
        <p
          className={cn(
            "text-sm whitespace-pre-wrap break-words",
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
            className="mt-1.5 font-mono text-[11px] text-muted-foreground underline-offset-2 outline-none hover:text-foreground hover:underline focus-visible:underline"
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
      return (
        <p className="my-1 flex items-center gap-3 font-mono text-[11px] text-faint before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border">
          {turnLabel(block)}
        </p>
      );
    case "error":
      return <ErrorBlock block={block} />;
    case "notice": {
      // A background command that ended: the command, how it ended, and what it printed.
      const ended = backgroundEnded(block.text);
      if (ended)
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
                    "shrink-0 font-mono text-[11px]",
                    ended.exit ? "text-destructive" : "text-faint",
                  )}
                >
                  {ended.exit === null ? "ended" : `exit ${ended.exit}`} ·{" "}
                  {spanLabel(ended.seconds * 1000)}
                </span>
                <Stamp time={block.time} />
              </>
            }
          >
            <pre className="mt-2 max-h-60 overflow-auto border-t pt-2 font-mono text-[12px] leading-relaxed whitespace-pre-wrap text-muted-foreground">
              {`$ ${ended.command}\n${ended.output}`.trimEnd()}
            </pre>
          </Fold>
        );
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
            <span className="font-mono text-[11px] text-faint">
              Context compacted
            </span>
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
    <div className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
      <div className="flex items-start gap-2">
        <CircleAlertIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
        <p className="min-w-0 flex-1 break-words">{summary}</p>
        {details && (
          <button
            type="button"
            aria-expanded={open}
            aria-controls={panel}
            onClick={() => setOpen(!open)}
            className="group/fold flex shrink-0 items-center gap-1 font-mono text-[11px] leading-5 opacity-80 outline-none hover:opacity-100 focus-visible:underline"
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
        <span className="shrink-0 font-mono text-[11px] text-faint uppercase">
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
      className={cn(
        "flex items-center gap-2 font-mono text-[11px] text-faint",
        ARRIVE,
      )}
    >
      <Spinner aria-hidden className="size-3" />
      Compacting context…
    </p>
  );
}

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
    Array.isArray(item) ? (
      <div
        key={`live:${item[0]!.id}`}
        className={cn(
          "divide-y overflow-hidden rounded-md border bg-card text-sm",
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
