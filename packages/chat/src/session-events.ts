import { useEffect, useMemo, useRef, useState } from "react";
import { ApiError, api, errorMessage, kernelUrl, request } from "./client";
import type { Approval, InputImage } from "./chat";
import {
  changeCount,
  isSubagent,
  patchCount,
  saidToPerson,
  toolPhrase,
  toolView,
} from "./tool-view";

/** What an agent's session did, in one model for pi, Claude Code and Codex (`/events`). */
export type SessionEvent = {
  /** Byte offset of the native record the event comes from. */
  at: number;
  /** The record's own timestamp, as the harness wrote it. */
  time: string | null;
} & (
  | {
      type: "input";
      text: string;
      images?: number;
      /** The inputs of ZeroLux's it is, by the ids the kernel kept them by, when its record says. */
      kept?: string[];
      /** The chat and delivery a ZeroLux envelope names: the turn belongs to that chat. */
      chat: string | null;
      delivery: string | null;
    }
  | { type: "text"; text: string }
  | { type: "thinking"; text: string }
  | { type: "tool_call"; id: string; name: string; input: unknown }
  | {
      type: "tool_result";
      id: string;
      output: unknown;
      error: boolean;
      /** A long output travels cut, its beginning as `output`: the whole one's size in bytes. */
      truncated?: number;
    }
  | { type: "input_edited"; before: number }
  | { type: "turn_started" }
  | { type: "turn_ended"; status: string }
  /**
   * `code` `signed_out`: the harness's sign-in is gone and must be made again, `provider` saying
   * whose. `details`: all the harness said, when `message` is the sentence of it.
   */
  | {
      type: "error";
      message: string;
      code?: "signed_out";
      provider?: string;
      details?: string;
    }
  | { type: "compacted"; summary: string | null }
  /** A command of the owner's to the harness, as `/compact`: it opens no turn. */
  | { type: "command"; text: string }
  /** What the harness tells the session by itself, as a background task's end: no one's input. */
  | { type: "notice"; text: string }
  /**
   * A message between the harness's own agents, each named by its path (`/root`,
   * `/root/logs`): `kind` is the harness's own (`new_task`, `message`, `final_answer`), and
   * `text` is null when the harness sealed it for the model alone.
   */
  | {
      type: "agent_message";
      from: string;
      to: string;
      kind: string | null;
      text: string | null;
    }
);

interface SessionEventPage {
  session_id: string;
  harness: string;
  events: SessionEvent[];
  /** Where the page starts: pass as `before` for earlier events; 0 at the record's start. */
  first: number;
  /** Where the page ends: pass as `after` for later events. */
  next: number;
  /** The native record's size when read: `next < end` means there is more. */
  end: number;
  /**
   * Of a record served by the branch its harness stands on, as pi's: where it last took
   * another one. Events read under another value may no longer be in sight.
   */
  branched?: number;
}

/**
 * A session's work as it is drawn: a tool call carries its result once there is one. `key` names
 * the event it comes from (a tool's call) by its record and place in it, so it holds as earlier
 * work arrives: a record can hold several events, and a page never splits one.
 */
export type SessionBlock = {
  key: string;
  /** When its event was recorded, as the harness wrote it. */
  time: string | null;
} & (
  | {
      kind: "input";
      text: string;
      images?: number;
      chat: string | null;
      /** Its offset in `/events`: a fork or a rewind before it names it. */
      at: number;
      /** The inputs of ZeroLux's it is, by the ids the kernel kept them by, when its record says. */
      kept?: string[];
    }
  | {
      kind: "text";
      text: string;
      /** Its offset in `/events`: a message of the record, as an extension refers to it. */
      at?: number;
    }
  | {
      kind: "thinking";
      text: string;
      /** When the next event came: how long the reasoning took. */
      until?: string | null;
    }
  | {
      kind: "tool";
      id: string;
      name: string;
      input: unknown;
      /** Absent while the tool still runs. */
      result?: {
        output: unknown;
        error: boolean;
        time: string | null;
        /** The record it is in: where its whole output is read. Every result read has it. */
        at?: number;
        /** It came cut: the whole output's size in bytes. */
        truncated?: number;
      };
      /** The turn ended before the tool gave anything back. */
      stopped?: boolean;
    }
  | {
      kind: "turn";
      status: string;
      /** When the turn's first event was recorded: with `time`, how long it worked. */
      since: string | null;
    }
  | {
      kind: "error";
      message: string;
      code?: "signed_out";
      provider?: string;
      details?: string;
    }
  | { kind: "compacted"; summary: string | null }
  | { kind: "command"; text: string }
  | { kind: "notice"; text: string }
  /** A message between agents: `purpose` is the harness's kind of it; `text` null when sealed. */
  | {
      kind: "agent_message";
      from: string;
      to: string;
      purpose: string | null;
      text: string | null;
    }
);
export type ToolBlock = Extract<SessionBlock, { kind: "tool" }>;

/** How ZeroLux opens what it tells a session by itself; a chat's messages name their chat. */
const TOLD = "[ZeroLux] ";

/**
 * What ZeroLux itself told a session, as how a background command ended, without its
 * opening: none for anyone's own words.
 */
export const toldByZeroLux = (text: string) =>
  text.startsWith(TOLD) && !/^Chat: .+; delivery: /m.test(text)
    ? text.slice(TOLD.length)
    : undefined;

/** A chat's message as ZeroLux brought it to a session: who wrote it, where, and its words. */
export interface DeliveredMessage {
  /** The chat it was written in. */
  chat: string;
  /** That chat as the envelope titles it: a thread by its own title. */
  title: string;
  /** Who wrote it, as the chat names them. */
  author: string;
  /** An agent wrote it. */
  peer: boolean;
  text: string;
}

// An envelope, as the kernel and the bridge write it: its chat, quoted, then the chat's and the
// delivery's IDs, the workspace and the open threads, then each message under its author.
const label = String.raw`"(?:[^"\\]|\\.)*"`;
const place = new RegExp(
  String.raw`^\[ZeroLux\] (?:thread (${label}) of ${label}(?: \(closed\))?|(${label}))$`,
);
const route = /^Chat: (.+); delivery: .+$/;
const author = new RegExp(
  String.raw`^(${label})( \(peer\))? \[message [^\]]*\]:$`,
);

/**
 * The chats' messages an input carries, one by one, each with its author and chat: the words
 * ZeroLux wrapped for the agent, without the wrapping and its IDs. None for an input that is
 * not only envelopes, whose words are shown as they are.
 */
export function deliveredMessages(
  text: string,
): DeliveredMessage[] | undefined {
  const lines = text.split("\n");
  const messages: { message: DeliveredMessage; lines: string[] }[] = [];
  let chat: { id: string; title: string } | undefined;
  let open: string[] | undefined;
  try {
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;
      const head = place.exec(line);
      const to = head && route.exec(lines[i + 1] ?? "");
      const by = chat && author.exec(line);
      if (head && to) {
        chat = { id: to[1]!, title: JSON.parse(head[1] ?? head[2]!) };
        open = undefined;
        i++;
      } else if (by) {
        open = [];
        messages.push({
          message: {
            chat: chat!.id,
            title: chat!.title,
            author: JSON.parse(by[1]!),
            peer: !!by[2],
            text: "",
          },
          lines: open,
        });
      } else if (open && line.startsWith(">"))
        open.push(line.replace(/^> ?/, ""));
      // Which workspace and which threads are open: the agent's to read, before its messages.
      else if (chat && !open && /^(?:Workspace|Threads): /.test(line)) continue;
      else if (line.trim()) return undefined;
    }
  } catch {
    return undefined;
  }
  return messages.length
    ? messages.map(({ message, lines }) => ({
        ...message,
        text: lines.join("\n").trimEnd(),
      }))
    : undefined;
}

/** What a message between agents is, by the harness's kind of it; another kind reads as named. */
export const agentMessagePurposes: Record<string, string> = {
  new_task: "Task",
  message: "Message",
  final_answer: "Answer",
};

/** Whose record a block is read from: a session of the workspace, or a native one of the project. */
export interface RecordOf {
  sessionId: string;
  native?: boolean;
}

/** Load pictures from the same authorized native row, never in every history page. */
export function useInputPictures(
  record: RecordOf | undefined,
  at: number,
  visible: boolean,
) {
  const path =
    record && visible
      ? `/sessions/${record.native ? "native/" : ""}${encodeURIComponent(record.sessionId)}/events/${at}`
      : undefined;
  const kernel = kernelUrl();
  const [read, setRead] = useState<{
    path: string;
    kernel: string;
    pictures: InputImage[];
  }>();
  useEffect(() => {
    if (!path) return;
    let current = true;
    request<{ images?: InputImage[] }>(kernel, path)
      .then((response) => {
        if (current) setRead({ path, kernel, pictures: response.images ?? [] });
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [kernel, path]);
  return read && read.path === path && read.kernel === kernel
    ? read.pictures
    : [];
}

/** A tool's whole output, read from the one record it is in. */
export async function wholeToolOutput(
  record: RecordOf,
  tool: ToolBlock,
  kernel = kernelUrl(),
) {
  if (tool.result?.at === undefined) return tool.result?.output;
  const { events } = await request<{ events: SessionEvent[] }>(
    kernel,
    `/sessions/${record.native ? "native/" : ""}${encodeURIComponent(record.sessionId)}/events/${tool.result.at}`,
  );
  const whole = events.find(
    (event) => event.type === "tool_result" && event.id === tool.id,
  );
  if (whole?.type !== "tool_result")
    throw new Error("The output is no longer in the session's record");
  return whole.output;
}

/**
 * What a tool gave back, whole: read from its record when a page carried it cut, while shown
 * (`record` is where; without it, the beginning stays). `cut`: only the beginning is here.
 */
export function useWholeOutput(
  tool: ToolBlock,
  record: RecordOf | undefined,
  kernel = kernelUrl(),
) {
  const cut =
    tool.result?.truncated !== undefined && tool.result.at !== undefined;
  const [whole, setWhole] = useState<{ output?: unknown; error?: string }>();
  const at = tool.result?.at;
  const sessionId = record?.sessionId;
  const native = record?.native;
  useEffect(() => {
    if (!cut || !sessionId) return;
    let live = true;
    setWhole(undefined);
    wholeToolOutput({ sessionId, native }, tool, kernel).then(
      (output) => live && setWhole({ output }),
      (error: unknown) => live && setWhole({ error: errorMessage(error) }),
    );
    return () => {
      live = false;
    };
    // The record and the tool's place in it say what to read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cut, sessionId, native, at, tool.id, kernel]);
  const read = whole && "output" in whole;
  return {
    output: read ? whole.output : tool.result?.output,
    reading: cut && !!sessionId && !whole,
    cut: cut && !read,
    error: whole?.error ?? "",
  };
}

/**
 * Where a fork that keeps a block goes on from (`SessionFork.at`): before the input after it;
 * after the last input, nowhere, and the fork keeps the whole session.
 */
export function forkAfter(blocks: SessionBlock[], key: string) {
  const index = blocks.findIndex((block) => block.key === key);
  if (index < 0) return undefined;
  const next = blocks
    .slice(index + 1)
    .find(
      (block): block is Extract<SessionBlock, { kind: "input" }> =>
        block.kind === "input",
    );
  return next?.at;
}

/** Events that can come between turns: the owner's commands, compactions, errors, notices. */
const between = new Set<SessionEvent["type"]>([
  "command",
  "compacted",
  "error",
  "notice",
]);

/**
 * What each recorded answer of a tool is as a block's: the same one however often the record
 * is read again as it grows, for what is read from it to be read once.
 */
const answers = new WeakMap<SessionEvent, NonNullable<ToolBlock["result"]>>();

/** The blocks of a session, in order: each tool result joins its call; a turn's start draws nothing. */
export function sessionBlocks(events: SessionEvent[]): SessionBlock[] {
  if (events.some((event) => event.type === "input_edited")) {
    const active: SessionEvent[] = [];
    for (const event of events) {
      if (event.type === "input_edited") {
        while (active.length && active[active.length - 1]!.at >= event.before)
          active.pop();
      } else active.push(event);
    }
    events = active;
  }
  const blocks: SessionBlock[] = [];
  const calls = new Map<string, ToolBlock>();
  // The calls whose words for the person are drawn as the agent's message.
  const said = new Map<string, ToolBlock>();
  let record = -1;
  let place = 0;
  let since: string | null = null;
  let thought: Extract<SessionBlock, { kind: "thinking" }> | undefined;
  for (const event of events) {
    place = event.at === record ? place + 1 : 0;
    record = event.at;
    const key = `${event.at}.${place}`;
    const { time } = event;
    // What can come between turns starts no turn's time: a turn's starts at its own work.
    if (!between.has(event.type)) since ??= time;
    if (thought) {
      thought.until = time;
      thought = undefined;
    }
    switch (event.type) {
      case "input":
        // What ZeroLux itself told the session, as how a background command ended: no
        // one's message.
        if (!event.chat && toldByZeroLux(event.text) !== undefined) {
          blocks.push({
            key,
            time,
            kind: "notice",
            text: toldByZeroLux(event.text)!,
          });
          break;
        }
        blocks.push({
          key,
          time,
          kind: "input",
          text: event.text,
          chat: event.chat,
          at: event.at,
          ...(event.images !== undefined ? { images: event.images } : {}),
          ...(event.kept ? { kept: event.kept } : {}),
        });
        break;
      case "text":
        blocks.push({
          key,
          time,
          kind: "text",
          text: event.text,
          at: event.at,
        });
        break;
      case "command":
        blocks.push({ key, time, kind: "command", text: event.text });
        break;
      case "notice":
        blocks.push({ key, time, kind: "notice", text: event.text });
        break;
      case "agent_message":
        blocks.push({
          key,
          time,
          kind: "agent_message",
          from: event.from,
          to: event.to,
          purpose: event.kind,
          text: event.text,
        });
        break;
      case "thinking":
        thought = { key, time, kind: "thinking", text: event.text };
        blocks.push(thought);
        break;
      case "tool_call": {
        // Codex records a command once more as it ends: read apart from its call, by a view
        // that follows it, that one is still the same call.
        const open = calls.get(event.id);
        if (open && !open.result) break;
        const call: ToolBlock = {
          key,
          time,
          kind: "tool",
          id: event.id,
          name: event.name,
          input: event.input,
        };
        // What a harness's own tool writes to the person is the agent's message: its words,
        // whole and in the open, never the inside of a tool's line.
        const words = saidToPerson(event.name, event.input);
        if (words !== undefined) {
          said.set(event.id, call);
          blocks.push({ key, time, kind: "text", text: words });
          break;
        }
        calls.set(event.id, call);
        blocks.push(call);
        break;
      }
      case "tool_result": {
        const result = answers.get(event) ?? {
          output: event.output,
          error: event.error,
          time,
          at: event.at,
          ...(event.truncated === undefined
            ? {}
            : { truncated: event.truncated }),
        };
        answers.set(event, result);
        const told = said.get(event.id);
        if (told) {
          said.delete(event.id);
          // Its words are drawn already: only a tool that failed is left to say so.
          if (event.error) blocks.push({ ...told, key, time, result });
          break;
        }
        const call = calls.get(event.id);
        if (call) call.result = result;
        else
          blocks.push({
            key,
            time,
            kind: "tool",
            id: event.id,
            name: "Tool",
            input: null,
            result,
          });
        break;
      }
      case "turn_ended":
        for (const call of calls.values())
          if (!call.result) call.stopped = true;
        calls.clear();
        said.clear();
        blocks.push({ key, time, kind: "turn", status: event.status, since });
        since = null;
        break;
      case "error":
        blocks.push({
          key,
          time,
          kind: "error",
          message: event.message,
          ...(event.code ? { code: event.code } : {}),
          ...(event.provider ? { provider: event.provider } : {}),
          ...(event.details ? { details: event.details } : {}),
        });
        break;
      case "compacted":
        blocks.push({ key, time, kind: "compacted", summary: event.summary });
        break;
    }
  }
  return blocks;
}

/** A request of the session, placed in its stream where it was made. */
export interface ApprovalItem {
  kind: "approval";
  key: string;
  approval: Approval;
}

/**
 * Blocks as they are listed: tools run one after another make one list, keyed by the first.
 * A subagent and a request each stand on their own.
 */
export interface ToolsRun {
  kind: "tools";
  key: string;
  tools: ToolBlock[];
}
export type BlockRun<T extends SessionBlock | ApprovalItem = SessionBlock> =
  | T
  | ToolsRun;

export function blockRuns<T extends SessionBlock | ApprovalItem>(
  blocks: T[],
): BlockRun<T>[] {
  const runs: BlockRun<T>[] = [];
  for (const block of blocks) {
    const last = runs.at(-1);
    if (block.kind !== "tool" || isSubagent(block)) runs.push(block);
    else if (last?.kind === "tools") last.tools.push(block);
    else runs.push({ kind: "tools", key: block.key, tools: [block] });
  }
  return runs;
}

/** When each correction of an input took back what followed it: from that input to the new one. */
function takenBack(events: SessionEvent[]) {
  const timed = events.filter((event) => event.time);
  return events.flatMap((event) => {
    if (event.type !== "input_edited") return [];
    const from = timed.find((one) => one.at >= event.before)?.time;
    const to = event.time ?? timed.find((one) => one.at >= event.at)?.time;
    return from && to ? [[Date.parse(from), Date.parse(to)] as const] : [];
  });
}

/**
 * A session's requests in its stream, each after the last block recorded before it was made;
 * one made after everything read stands at the end. One that was answered in what a
 * correction took back (`events`) went with it.
 */
export function placeApprovals(
  blocks: SessionBlock[],
  approvals: Approval[],
  events: SessionEvent[] = [],
): (SessionBlock | ApprovalItem)[] {
  const items: (SessionBlock | ApprovalItem)[] = [...blocks];
  const gone = takenBack(events);
  const sorted = approvals
    .filter(
      ({ status, created_at: at }) =>
        status === "pending" ||
        !gone.some(([from, to]) => at >= from && at < to),
    )
    .sort((a, b) => a.created_at - b.created_at);
  for (const approval of sorted) {
    const item: ApprovalItem = { kind: "approval", key: approval.id, approval };
    let at = items.length;
    while (at > 0) {
      const before = items[at - 1]!;
      const time =
        before.kind === "approval"
          ? before.approval.created_at
          : before.time
            ? Date.parse(before.time)
            : NaN;
      if (Number.isNaN(time) || time <= approval.created_at) break;
      at--;
    }
    items.splice(at, 0, item);
  }
  return items;
}

/** How much of a session's work is drawn: the outcome, the usual lines, or every step open. */
export type Density = "compact" | "normal" | "detailed";
export const densityLabels: Record<Density, string> = {
  compact: "Compact",
  normal: "Normal",
  detailed: "Detailed",
};

/** The work an agent did for a chat, from the input whose envelope named the delivery. */
export interface ChatTurn {
  delivery: string;
  /** When the input arrived, as the harness wrote it. */
  time: string | null;
  events: SessionEvent[];
  /** The turn ended, or a later input took it over; until then it is still running. */
  ended: boolean;
}

/**
 * A chat's turns in a session's events, in order: each starts at an input naming that chat
 * and runs until the turn ends or another input arrives.
 */
export function chatTurns(events: SessionEvent[], chatId: string): ChatTurn[] {
  const turns: ChatTurn[] = [];
  let current: ChatTurn | undefined;
  for (const event of events) {
    if (event.type === "input") {
      if (current) current.ended = true;
      current =
        event.chat === chatId && event.delivery
          ? {
              delivery: event.delivery,
              time: event.time,
              events: [],
              ended: false,
            }
          : undefined;
      if (current) turns.push(current);
    } else if (
      current &&
      event.type !== "turn_started" &&
      event.type !== "command"
    ) {
      current.events.push(event);
      if (event.type === "turn_ended") {
        current.ended = true;
        current = undefined;
      }
    }
  }
  return turns;
}

/** How long a turn took, from its input to its last event with a time. */
function turnTime(turn: ChatTurn): number | undefined {
  const last = [...turn.events].reverse().find((e) => e.time)?.time;
  if (!turn.time || !last) return undefined;
  return Date.parse(last) - Date.parse(turn.time);
}

/** A span of time, short: 45s, 12m, 2h 5m. */
export function spanLabel(ms: number): string {
  const seconds = Math.max(1, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  return `${Math.floor(minutes / 60)}h${minutes % 60 ? ` ${minutes % 60}m` : ""}`;
}

/** How long work went and how it ended: "worked for 3m", "was interrupted after 1m". */
function workPhrase(ms: number | undefined, status?: string) {
  const span = ms === undefined || Number.isNaN(ms) ? "" : spanLabel(ms);
  return status === "interrupted"
    ? `was interrupted${span && ` after ${span}`}`
    : status === "error"
      ? `stopped on an error${span && ` after ${span}`}`
      : `worked${span && ` for ${span}`}`;
}

/**
 * The command its person ran themselves in the session's folder, when a tool is one: neither
 * a call of the agent's nor in any turn.
 */
export const ownCommand = (tool: { id: string; input: unknown }) => {
  const command = (tool.input as { command?: unknown } | null)?.command;
  return tool.id.startsWith("own:") && typeof command === "string"
    ? command.replace(/\s+/g, " ").trim()
    : undefined;
};

/**
 * An error as shown: a sentence, and all the harness said a tap away. One that comes whole as
 * its message, from a kernel that gives no `details`, shows its first line and keeps the rest.
 */
export function errorShown(block: { message: string; details?: string }): {
  summary: string;
  details?: string;
} {
  if (block.details) return { summary: block.message, details: block.details };
  const whole = block.message.trim();
  const line = whole.split("\n", 1)[0]!.trim();
  const summary = line.length > 200 ? `${line.slice(0, 200)}…` : line;
  return summary === whole ? { summary } : { summary, details: whole };
}

/** A turn's end as a divider says it: "Worked for 2m 13s", "Was interrupted after 1m". */
export function turnLabel(block: Extract<SessionBlock, { kind: "turn" }>) {
  const phrase = workPhrase(
    block.since && block.time
      ? Date.parse(block.time) - Date.parse(block.since)
      : undefined,
    block.status,
  );
  return phrase[0]!.toUpperCase() + phrase.slice(1);
}

/** "Thought for 4s" once the next step came; until then, still thinking. */
export function thoughtLabel(
  block: Extract<SessionBlock, { kind: "thinking" }>,
) {
  const ms =
    block.time && block.until
      ? Date.parse(block.until) - Date.parse(block.time)
      : NaN;
  return ms >= 1000 ? `Thought for ${spanLabel(ms)}` : "Thinking";
}

/**
 * The blocks that arrived after the last one shown, for a list to animate them in: what loads
 * first, or earlier above, is simply there.
 */
export function useArrivals(blocks: { key: string }[]): Set<string> {
  const shown = useRef<{ keys: Set<string>; last?: string }>({
    keys: new Set(),
  });
  const { keys, last } = shown.current;
  const after =
    last === undefined ? -1 : blocks.findIndex((b) => b.key === last);
  const fresh = new Set(
    after < 0
      ? []
      : blocks
          .slice(after + 1)
          .filter((b) => !keys.has(b.key))
          .map((b) => b.key),
  );
  useEffect(() => {
    shown.current = {
      keys: new Set(blocks.map((b) => b.key)),
      last: blocks.at(-1)?.key,
    };
  });
  return fresh;
}

/** A finished turn in a few words, after the agent's name: how it went, what it changed and ran. */
export function turnLine(turn: ChatTurn, blocks: SessionBlock[]): string {
  const last = blocks.at(-1);
  const { tools, reasoned, files, added, removed } = turnSummary(blocks);
  return [
    workPhrase(turnTime(turn), last?.kind === "turn" ? last.status : undefined),
    files && `${files} ${files === 1 ? "file" : "files"} +${added} −${removed}`,
    tools && `${tools} ${tools === 1 ? "tool" : "tools"}`,
    reasoned && "reasoned",
  ]
    .filter(Boolean)
    .join(" · ");
}

/** A turn's work in numbers: its tools, the files it changed and their lines, whether it reasoned. */
export function turnSummary(blocks: SessionBlock[]) {
  const tools = blocks.filter((b): b is ToolBlock => b.kind === "tool");
  const changed = new Set<string>();
  let added = 0;
  let removed = 0;
  for (const tool of tools) {
    if (tool.result?.error) continue;
    const view = toolView(tool.name, tool.input);
    const change =
      view.kind === "edit"
        ? { paths: [view.path], ...changeCount(view.changes) }
        : view.kind === "write"
          ? {
              paths: [view.path],
              ...changeCount([{ before: "", after: view.text }]),
            }
          : view.kind === "patch"
            ? { paths: view.files, ...patchCount(view.patch) }
            : undefined;
    if (!change) continue;
    for (const path of change.paths) changed.add(path);
    added += change.added;
    removed += change.removed;
  }
  return {
    tools: tools.length,
    reasoned: blocks.some((b) => b.kind === "thinking"),
    files: changed.size,
    added,
    removed,
  };
}

/** What a running turn is doing now: its running tool, its reasoning or its writing. */
export function currentStep(blocks: SessionBlock[]): string | undefined {
  const last = blocks.at(-1);
  if (!last) return undefined;
  if (last.kind === "tool" && !last.result && !last.stopped) {
    const { verb, subject } = toolPhrase(toolView(last.name, last.input), true);
    return subject ? `${verb} ${subject}` : verb;
  }
  // A reasoning summary that opens with a bold heading says what it is about.
  if (last.kind === "thinking")
    return /^\s*\*\*(.+?)\*\*/.exec(last.text)?.[1] ?? "Thinking";
  if (last.kind === "text") return "Writing";
  return undefined;
}

const UPDATE = "Update the kernel to see agents' work.";
/** Past the end of any record: a read back from here starts at the end. */
const LATEST = Number.MAX_SAFE_INTEGER;

/** What has been read of a session's events: a stretch of its record, up to the latest. */
export interface SessionRecord {
  events: SessionEvent[];
  /** Where the events read start; 0 at the record's start; absent before the first read. */
  first?: number;
  /** Where they end: later events are read from here. */
  next: number;
  error: string;
  /** How many times what was read no longer held, and was read again. */
  anew: number;
}

/**
 * Reads a session's events back from the end, and forward as the record grows: all its
 * work, or with `chat` only the turns that chat's messages opened. One read at a time.
 */
// Every record read on screen, read to its end when notices may have been missed.
const reading = new Set<{
  sessionId: string;
  reset: () => Promise<void>;
  grow: (end: number) => Promise<void>;
}>();

/** A rewind can replace the record with a shorter one. Its old byte cursor no longer applies. */
export async function recordEdited(sessionId: string) {
  await Promise.all(
    [...reading]
      .filter((reader) => reader.sessionId === sessionId)
      .map((reader) => reader.reset()),
  );
}

/** After a reconnection, every record on screen is read to its end: notices may have been missed. */
export function recordsResync() {
  return Promise.all(
    [...reading].map((reader) => reader.grow(Number.MAX_SAFE_INTEGER)),
  );
}

export function sessionReader(
  sessionId: string,
  chat: string | undefined,
  changed: (record: SessionRecord) => void,
  /** One of its subagents, whose events come in the same pages. */
  subagent?: string,
  /** A native session of the project, not in the workspace: read where its harness keeps it. */
  native = false,
  /** Follow only new events, without retaining history (for example, to read them aloud). */
  tail?: { append: (events: SessionEvent[]) => void; reset: () => void },
) {
  const record: SessionRecord = { events: [], next: 0, error: "", anew: 0 };
  let closed = false;
  let queue = Promise.resolve();
  const page = (cursor: string) =>
    api<SessionEventPage>(
      `/sessions/${native ? "native/" : ""}${encodeURIComponent(sessionId)}${subagent ? `/subagents/${encodeURIComponent(subagent)}` : ""}/events?${cursor}${chat ? `&chat=${encodeURIComponent(chat)}` : ""}`,
    );
  // Drawn once per read, when it is over and changed something: never page by page.
  let shown = "";
  const show = () => {
    // Where reading stands is not on screen: only what was read, and whether there is more.
    const now = `${record.first}:${record.events.length}:${record.error}`;
    if (closed || now === shown) return;
    shown = now;
    changed({ ...record });
  };
  const run = (step: () => Promise<void>) =>
    (queue = queue.then(async () => {
      if (closed) return;
      try {
        await step();
        record.error = "";
      } catch (error) {
        record.error =
          error instanceof ApiError && error.status === 404
            ? UPDATE
            : errorMessage(error);
      }
      show();
    }));
  // The branch what is held was read under, for a record served by one.
  let branched: number | undefined;
  /** Whether a page is of the branch what is held was read under. */
  const sameBranch = (read: SessionEventPage) =>
    record.first === undefined ||
    read.branched === undefined ||
    read.branched === branched;
  /** What is held is dropped, and the record is read again from its end. */
  const afresh = async () => {
    if (tail) {
      tail.reset();
      record.first = undefined;
    }
    const fresh = await page(`before=${LATEST}`);
    record.anew++;
    branched = fresh.branched;
    record.events = tail ? [] : fresh.events;
    record.first = fresh.first;
    record.next = fresh.next;
    wanted = fresh.end;
    owed = undefined;
    shown = "";
  };
  /** The page before what is read: the record's last one, when nothing is read yet. */
  const back = async () => {
    const read = await page(`before=${record.first ?? LATEST}`);
    // A kernel that reads only forward has no `first`.
    if (read.first === undefined) throw new Error(UPDATE);
    // Its harness stands on another branch since: what is held is not what is in sight.
    if (!sameBranch(read)) return afresh();
    branched = read.branched;
    if (record.first === undefined) record.next = read.next;
    record.first = read.first;
    if (!tail && read.events.length)
      record.events = [...read.events, ...record.events];
  };
  // The furthest end asked for, and a way back that failed before it got there: a read
  // that failed goes there again.
  let wanted = 0;
  let owed: { since?: number; place?: number } | undefined;
  const reader = {
    sessionId,
    reset: () => run(afresh),
    /**
     * Earlier events: one page; with `since` (ms), back to an event at or before it; with
     * `place`, back to that place of the record, and nothing when it is read already.
     */
    earlier: (since?: number, place?: number) =>
      run(async () => {
        const short = () =>
          place !== undefined && (record.first ?? Infinity) > place;
        if (place !== undefined && !short()) return;
        owed = { since, place };
        do {
          if (record.first === 0 || closed) break;
          await back();
        } while (
          short() ||
          (since !== undefined && !reached(record.events, since))
        );
        owed = undefined;
      }),
    /** Later events, up to `end`: the record's size its latest notice gave. */
    grow: (end: number) =>
      run(async () => {
        wanted = Math.max(wanted, end);
        // The first page never came, as when the kernel did not answer: it is read first.
        if (record.first === undefined && !closed) await back();
        while (record.first !== undefined && record.next < end && !closed) {
          const from = record.next;
          const read = await page(`after=${from}`);
          if (closed) return;
          if (!sameBranch(read)) return afresh();
          if (tail) {
            if (read.next < from) tail.reset();
            else if (read.next > from)
              tail.append(
                read.events.filter(
                  (event) => event.at >= from && event.at < read.next,
                ),
              );
          } else if (read.events.length)
            record.events = [...record.events, ...read.events];
          record.next = read.next;
          // A record still being written stops at its last whole line.
          if (read.next >= read.end || read.next === from) return;
        }
      }),
    /** Reads again what the last read failed to: back as far as asked, and on to the end asked. */
    again: async () => {
      if (owed) await reader.earlier(owed.since, owed.place);
      await reader.grow(wanted);
    },
    close: () => {
      closed = true;
      reading.delete(reader);
    },
  };
  reading.add(reader);
  return reader;
}
type SessionReader = ReturnType<typeof sessionReader>;

/** The earliest event read is at or before `since`: everything after it is read. */
const reached = (events: SessionEvent[], since: number) => {
  const time = events.find((e) => e.time)?.time;
  return !!time && Date.parse(time) <= since;
};

const unread: SessionRecord = { events: [], next: 0, error: "", anew: 0 };

/**
 * A session's work, the latest first: earlier pages on request, later events whenever `grown`
 * changes (the `end` of its latest `session.output` notice). With `subagent`, that subagent's
 * work instead, read to its end whenever the session's record grows. A `native` session of the
 * project, which sends no notices, is read to its end every few seconds.
 */
export function useSessionEvents(
  sessionId: string,
  grown?: number,
  subagent?: string,
  native = false,
) {
  const [record, setRecord] = useState(unread);
  const reader = useRef<SessionReader>(undefined);
  useEffect(() => {
    const opened = sessionReader(
      sessionId,
      undefined,
      setRecord,
      subagent,
      native,
    );
    reader.current = opened;
    setRecord(unread);
    void opened.earlier();
    if (!native) return opened.close;
    // One read at a time: a slow one is not joined by others waiting behind it.
    let reading: Promise<void> | undefined;
    const timer = setInterval(() => {
      reading ??= opened.grow(LATEST).finally(() => (reading = undefined));
    }, 3000);
    return () => {
      clearInterval(timer);
      opened.close();
    };
  }, [sessionId, subagent, native]);
  useEffect(() => {
    if (grown === undefined) return;
    // No notice says where a subagent's record ends: it is read to its end.
    void reader.current?.grow(subagent ? Number.MAX_SAFE_INTEGER : grown);
  }, [sessionId, grown, subagent]);
  useEffect(() => {
    // A read the kernel did not answer is tried again by itself until it does. A kernel too
    // old to read a record says so, and is not asked again.
    if (!record.error || record.error === UPDATE) return;
    const timer = setInterval(() => void reader.current?.again(), 3000);
    return () => clearInterval(timer);
  }, [record.error]);
  return {
    events: record.events,
    error: record.error,
    loading: record.first === undefined && !record.error,
    /** There is earlier work to read. */
    more: !!record.first,
    /** Reads the page before; it resolves once that page is read. */
    earlier: () => reader.current?.earlier() ?? Promise.resolve(),
    /** Reads back to a place of the record; it resolves once that is in. */
    backTo: (place: number) =>
      reader.current?.earlier(undefined, place) ?? Promise.resolve(),
    anew: record.anew,
  };
}

/** One agent session's work in a chat. */
interface ChatWork {
  sessionId: string;
  turns: ChatTurn[];
  error: string;
}

/**
 * The work each session did for a chat, turn by turn: read back to `since` (the oldest
 * message shown, in ms), then followed as each record grows.
 */
export function useChatWork(
  chat: string,
  sessionIds: string[],
  outputs: Record<string, { end: number }>,
  since: number | undefined,
): ChatWork[] {
  const [records, setRecords] = useState<Record<string, SessionRecord>>({});
  const readers = useRef(new Map<string, SessionReader>());
  const key = sessionIds.join(" ");
  useEffect(() => {
    const opened = new Map(
      (key ? key.split(" ") : []).map((id) => [
        id,
        sessionReader(id, chat, (record) =>
          setRecords((all) => ({ ...all, [id]: record })),
        ),
      ]),
    );
    readers.current = opened;
    setRecords({});
    return () => opened.forEach((reader) => reader.close());
  }, [chat, key]);
  useEffect(() => {
    const from = since ?? Date.now();
    readers.current.forEach((reader) => void reader.earlier(from));
  }, [chat, key, since]);
  useEffect(() => {
    readers.current.forEach((reader, id) => {
      const end = outputs[id]?.end;
      if (end !== undefined) void reader.grow(end);
    });
  }, [chat, key, outputs]);
  // A read the kernel did not answer is tried again by itself until it does.
  const failed = sessionIds
    .filter((id) => records[id]?.error && records[id]!.error !== UPDATE)
    .join(" ");
  useEffect(() => {
    if (!failed) return;
    const timer = setInterval(
      () =>
        failed
          .split(" ")
          .forEach((id) => void readers.current.get(id)?.again()),
      3000,
    );
    return () => clearInterval(timer);
  }, [failed]);
  return useMemo(
    () =>
      sessionIds.map((sessionId) => ({
        sessionId,
        turns: chatTurns(records[sessionId]?.events ?? [], chat),
        error: records[sessionId]?.error ?? "",
      })),
    // The key stands for the ids.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [records, chat, key],
  );
}
