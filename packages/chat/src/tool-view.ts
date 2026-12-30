import type { SessionBlock, ToolBlock } from "./session-events";

/**
 * A tool call as it is drawn: what kind of work it is, with its fields ready, the same for pi,
 * Claude Code and Codex, whatever each harness names its tools.
 */
export type ToolView =
  | {
      kind: "command";
      /** Each command it ran, in order; a Codex script may run several. */
      commands: string[];
      description?: string;
      /** A script whose commands could not be told apart: shown as it is. */
      script?: string;
    }
  | { kind: "read"; path: string; lines?: string }
  | { kind: "edit"; path: string; changes: TextChange[] }
  | { kind: "write"; path: string; text: string }
  | { kind: "patch"; files: string[]; patch: string }
  | { kind: "search"; pattern: string; path?: string }
  | { kind: "web"; query?: string; url?: string }
  | {
      kind: "agent";
      action: AgentAction;
      /** What a started agent is to do, in a few words. */
      title?: string;
      /** What it is told or hands back, when it can be read. */
      prompt?: string;
      /** Whom it acts on: an agent's name, a Codex agent's path, or a task's ID. */
      target?: string;
      /** What it is told is sealed by its provider, and cannot be read here. */
      encrypted?: boolean;
    }
  | { kind: "plan"; steps: PlanStep[] }
  /** What the harness asks the person, with its own tool for it. */
  | { kind: "ask"; questions: AskedQuestion[] }
  /** Words a tool carries for the person: a plan it proposes, a message, a notification. */
  | { kind: "note"; name: string; text: string }
  | {
      kind: "zerolux";
      action: (typeof ZEROLUX)[keyof typeof ZEROLUX];
      chat?: string;
      /** What it says, starts or runs: a message, a session's first input, a command. */
      text?: string;
      title?: string;
    }
  | {
      kind: "mcp";
      server: string;
      tool: string;
      args: Record<string, unknown>;
    }
  | { kind: "other"; name: string; args: unknown };

/**
 * What one agent does with others: starts one, writes to one, gives it a task, waits for them,
 * interrupts, closes or resumes one, stops a task, lists them, or hands its work back.
 */
type AgentAction =
  | "start"
  | "message"
  | "task"
  | "wait"
  | "interrupt"
  | "close"
  | "resume"
  | "stop"
  | "list"
  | "handback";

interface TextChange {
  before: string;
  after: string;
}
export interface PlanStep {
  text: string;
  status: "pending" | "active" | "done";
}
/** A question a harness asks the person: its words, and the answers it suggests. */
export interface AskedQuestion {
  text: string;
  /** A word or two that names it, when the harness gives one. */
  header?: string;
  options: { label: string; description?: string }[];
  /** Several answers may be chosen. */
  multiple: boolean;
}

/** A message its provider sealed (Codex's agents' own): it has no words to show here. */
const sealed = (value: unknown) =>
  typeof value === "string" && /^gAAAAA[\w-]{40,}={0,2}$/.test(value);

/** A short line for what a tool was given: its command, path, pattern, query or first text. */
export function toolLine(input: unknown): string {
  if (!input || typeof input !== "object") return "";
  const fields = input as Record<string, unknown>;
  const first =
    fields.command ??
    fields.file_path ??
    fields.path ??
    fields.pattern ??
    fields.query ??
    Object.values(fields).find(
      (value) => typeof value === "string" && !sealed(value),
    );
  return typeof first === "string" ? first : "";
}

const text = (value: unknown) => (typeof value === "string" ? value : "");
const fields = (input: unknown): Record<string, unknown> =>
  input && typeof input === "object" && !Array.isArray(input)
    ? (input as Record<string, unknown>)
    : {};

/** Lines a read covers, from an offset and a limit. */
function lines(offset: unknown, limit: unknown) {
  const from = typeof offset === "number" ? offset : undefined;
  const count = typeof limit === "number" ? limit : undefined;
  if (from === undefined && count === undefined) return undefined;
  const start = from ?? 1;
  return count === undefined
    ? `from line ${start}`
    : `lines ${start}–${start + count - 1}`;
}

/** The commands a Codex script runs through `exec_command`, in order. */
function scriptCommands(script: string) {
  const commands: string[] = [];
  for (const match of script.matchAll(
    /exec_command\(\s*\{\s*"?cmd"?\s*:\s*("(?:[^"\\]|\\.)*")/g,
  ))
    try {
      commands.push(JSON.parse(match[1]!) as string);
    } catch {
      // A literal JSON cannot read stays out; the script is still shown.
    }
  return commands;
}

/** A string a Codex script writes, as its JavaScript literal: `"…"` or `'…'`. */
const LITERAL = String.raw`("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')`;
const literal = (written: string) => {
  try {
    return written.startsWith('"')
      ? (JSON.parse(written) as string)
      : written.slice(1, -1).replace(/\\(.)/g, "$1");
  } catch {
    return "";
  }
};

/**
 * What a Codex script looks up on the web through `web.run`: what it searches for and the
 * pages it opens. None for a script that does not use the web.
 */
function scriptWeb(script: string) {
  if (!/\bweb__run\s*\(/.test(script)) return;
  const all = (key: string) =>
    [...script.matchAll(new RegExp(String.raw`\b${key}\s*:\s*${LITERAL}`, "g"))]
      .map((match) => literal(match[1]!))
      .filter(Boolean);
  return {
    queries: all("q"),
    urls: all("ref_id").filter((ref) => /^https?:\/\//.test(ref)),
  };
}

/**
 * The one tool a Codex script calls, with what it gives it: `tools.write_stdin({…})` reads as
 * that tool does. None for a script that calls several, or gives one more than a plain value.
 */
function scriptCall(script: string) {
  const calls = [...script.matchAll(/\btools\.(\w+)\s*\(/g)];
  if (calls.length !== 1) return;
  const [call] = calls;
  // Its argument as JSON: the keys a script leaves bare are quoted, its strings kept.
  let json = "";
  let depth = 0;
  for (let at = call!.index + call![0].length; at < script.length;) {
    const rest = script.slice(at);
    const string = new RegExp(`^${LITERAL}`).exec(rest)?.[1];
    const key = /^[A-Za-z_$][\w$]*(?=\s*:)/.exec(rest)?.[0];
    if (string) {
      json += JSON.stringify(literal(string));
      at += string.length;
    } else if (key && /[{,]\s*$/.test(json)) {
      json += JSON.stringify(key);
      at += key.length;
    } else {
      const char = script[at]!;
      if ("{[".includes(char)) depth++;
      if ("}]".includes(char)) depth--;
      if (char === ")" && depth === 0) break;
      json += char;
      at++;
    }
  }
  try {
    return { name: call![1]!, input: JSON.parse(json) as unknown };
  } catch {
    return;
  }
}

const ZEROLUX = {
  send: "send",
  reply: "reply",
  inbox: "inbox",
  thread: "thread",
  close_thread: "close",
  reload: "reload",
  session_start: "start-session",
  task_start: "start-session",
  session_read: "read-session",
  task_read: "read-session",
  session_send: "write-session",
  session_stop: "stop-session",
  background_run: "run",
  background_read: "read-run",
  background_stop: "stop-run",
  background_list: "list-runs",
} as const;

/** One agent's call on others, from what its harness gave it. */
function agentCall(
  action: AgentAction,
  args: Record<string, unknown>,
  said: unknown,
  target?: unknown,
): Extract<ToolView, { kind: "agent" }> {
  const encrypted = args.encrypted === true || sealed(said);
  return {
    kind: "agent",
    action,
    prompt: (!encrypted && text(said)) || undefined,
    target: text(target) || undefined,
    ...(encrypted ? { encrypted } : {}),
  };
}

const PLAN = {
  pending: "pending",
  in_progress: "active",
  completed: "done",
} as const;

/**
 * The words a harness's own tool carries to the person: Codex writing to them, Claude Code
 * notifying them. They are the agent's message, not a tool's work: wherever a session is drawn
 * or read they stand among its words, whole. The kernel's summary of a session
 * (`native_events.rs`) and what a delegating agent reads of it (`delegation.ts`) take them the
 * same way.
 */
export function saidToPerson(name: string, input: unknown): string | undefined {
  if (name !== "send_message_to_user_async" && name !== "PushNotification")
    return undefined;
  const words = text(fields(input).message);
  return words.trim() ? words : undefined;
}

/** What a tool call is, from its name and input, for any harness. */
export function toolView(name: string, input: unknown): ToolView {
  const args = fields(input);
  const zerolux = /^(?:mcp__zerolux__|zerolux_)(\w+)$/.exec(name)?.[1];
  if (zerolux && zerolux in ZEROLUX)
    return {
      kind: "zerolux",
      action: ZEROLUX[zerolux as keyof typeof ZEROLUX],
      chat: text(args.chat) || undefined,
      text: text(args.text ?? args.prompt ?? args.command) || undefined,
      title: text(args.title) || undefined,
    };
  const mcp = /^mcp__(.+?)__(.+)$/.exec(name);
  if (mcp) return { kind: "mcp", server: mcp[1]!, tool: mcp[2]!, args };
  switch (name) {
    case "Bash":
    case "bash":
    case "Monitor":
      return {
        kind: "command",
        commands: [text(args.command)],
        description: text(args.description) || undefined,
      };
    case "shell":
    case "exec_command": {
      const command = args.cmd ?? args.command;
      return {
        kind: "command",
        commands: [Array.isArray(command) ? command.join(" ") : text(command)],
      };
    }
    case "exec": {
      const script = typeof input === "string" ? input : text(args.input);
      const commands = scriptCommands(script);
      if (commands.length) return { kind: "command", commands };
      const web = scriptWeb(script);
      if (web && (web.queries.length || web.urls.length))
        return {
          kind: "web",
          query: web.queries.join(" · ") || undefined,
          url: web.urls[0],
        };
      const call = scriptCall(script);
      return call && call.name !== "exec"
        ? toolView(call.name, call.input)
        : { kind: "command", commands: [], script };
    }
    case "Read":
    case "read":
      return {
        kind: "read",
        path: text(args.file_path ?? args.path),
        lines: lines(args.offset, args.limit),
      };
    case "Edit":
    case "MultiEdit":
    case "edit": {
      const edits = Array.isArray(args.edits) ? args.edits.map(fields) : [args];
      return {
        kind: "edit",
        path: text(args.file_path ?? args.path),
        changes: edits.map((edit) => ({
          before: text(edit.old_string ?? edit.oldText),
          after: text(edit.new_string ?? edit.newText),
        })),
      };
    }
    case "Write":
    case "write":
      return {
        kind: "write",
        path: text(args.file_path ?? args.path),
        text: text(args.content),
      };
    case "apply_patch": {
      const patch = typeof input === "string" ? input : text(args.input);
      return {
        kind: "patch",
        patch,
        files: [
          ...patch.matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm),
        ].map((m) => m[1]!.trim()),
      };
    }
    case "Grep":
    case "Glob":
    case "grep":
    case "find":
      return {
        kind: "search",
        pattern: text(args.pattern),
        path: text(args.path) || undefined,
      };
    case "WebSearch":
    case "web_search":
    case "web_search_claude":
    case "web_search_codex":
      return {
        kind: "web",
        query: text(args.query) || undefined,
        url: text(args.url) || undefined,
      };
    case "WebFetch":
      return { kind: "web", url: text(args.url) };
    case "Agent":
    case "Task":
    case "spawn_agent":
      return {
        ...agentCall("start", args, args.prompt ?? args.message),
        title: text(args.description ?? args.task_name) || "Subagent",
      };
    case "send_message":
    case "send_input":
    case "SendMessage":
      return agentCall("message", args, args.message, args.target ?? args.to);
    case "followup_task":
      return agentCall("task", args, args.message, args.target);
    case "wait_agent":
    case "wait":
      return agentCall("wait", args, undefined);
    case "interrupt_agent":
      return agentCall("interrupt", args, undefined, args.target);
    case "close_agent":
      return agentCall("close", args, undefined, args.target);
    case "resume_agent":
      return agentCall("resume", args, undefined, args.id);
    case "TaskStop":
      return agentCall("stop", args, undefined, args.task_id ?? args.shell_id);
    case "list_agents":
    case "ListAgents":
      return agentCall("list", args, undefined, args.path_prefix);
    case "SubagentHandback":
      return agentCall("handback", args, args.message);
    case "ExitPlanMode":
      if (text(args.plan)) return { kind: "note", name, text: text(args.plan) };
      break;
    case "send_message_to_user_async":
    case "PushNotification":
      if (text(args.message))
        return { kind: "note", name, text: text(args.message) };
      break;
    case "NotebookEdit":
      if (text(args.notebook_path) && typeof args.new_source === "string")
        return {
          kind: "write",
          path: text(args.notebook_path),
          text: args.new_source,
        };
      break;
    // Claude Code's and Codex's own tools to ask the person: Codex's suggestions are plain
    // labels, Claude Code's carry a description.
    case "AskUserQuestion":
    case "request_user_input":
    case "request_user_input_async":
      return {
        kind: "ask",
        questions: (Array.isArray(args.questions) ? args.questions : [])
          .map((item): AskedQuestion => {
            const asked = fields(item);
            return {
              text: text(asked.question) || text(asked.title),
              header: text(asked.header) || undefined,
              options: (Array.isArray(asked.options) ? asked.options : [])
                .map((option) =>
                  typeof option === "string"
                    ? { label: option }
                    : {
                        label: text(fields(option).label),
                        description:
                          text(fields(option).description) || undefined,
                      },
                )
                .filter((option) => option.label),
              multiple: asked.multiSelect === true,
            };
          })
          .filter((asked) => asked.text),
      };
    case "TodoWrite":
    case "update_plan": {
      const items = (Array.isArray(args.todos) ? args.todos : args.plan) ?? [];
      return {
        kind: "plan",
        steps: (Array.isArray(items) ? items : []).map((item) => {
          const step = fields(item);
          return {
            text: text(step.content ?? step.step),
            status: PLAN[text(step.status) as keyof typeof PLAN] ?? "pending",
          };
        }),
      };
    }
  }
  return { kind: "other", name, args: input };
}

/** What a tool gave back, read the same way for every harness. */
export interface ToolOutcome {
  /** Its text; for commands Codex runs in a script, what each command printed. */
  text: string;
  /** Its images, as data URLs. */
  images: string[];
  /** A command's exit code: the first that failed, else the last one reported. */
  exit?: number;
  /** The person, or a permission check, refused the call. */
  denied: boolean;
  timedOut: boolean;
}

const DENIED =
  /^(?:The user doesn't want to proceed with this tool use|Permission (?:for this (?:action|command)|to use .+?) (?:was|has been) denied)/;

/** A Codex agent's status, in words: `running`, or how it ended with what it last said. */
function agentStatus(status: unknown): string {
  if (typeof status === "string") return status.replaceAll("_", " ");
  const [[state, said] = []] = Object.entries(fields(status));
  if (!state) return "";
  const words = state.replaceAll("_", " ");
  return text(said) ? `${words}: ${text(said)}` : words;
}

/**
 * What an agent call answered, in words. Codex's agent tools answer the model in JSON: the
 * name of the agent started, how a wait ended, each agent's status. A started agent's name
 * and a message's receipt say nothing more than the call does; anything else is as it came.
 */
export function agentReply(output: string): string {
  let answer: Record<string, unknown>;
  try {
    answer = fields(JSON.parse(output));
  } catch {
    return output;
  }
  const keys = Object.keys(answer);
  const only = (...known: string[]) =>
    keys.length > 0 && keys.every((key) => known.includes(key));
  if (
    only("task_name", "nickname") ||
    only("agent_id", "nickname") ||
    only("submission_id")
  )
    return "";
  if (only("message", "timed_out") && typeof answer.message === "string")
    return answer.message;
  if (only("status", "timed_out") && typeof answer.status === "object")
    return (
      Object.entries(fields(answer.status))
        .map(([agent, status]) => `${agent}: ${agentStatus(status)}`)
        .join("\n") || (answer.timed_out ? "timed out" : "")
    );
  if (only("previous_status")) return agentStatus(answer.previous_status);
  if (only("status")) return agentStatus(answer.status);
  if (only("agents") && Array.isArray(answer.agents))
    return answer.agents
      .map(fields)
      .map(
        (agent) =>
          `${text(agent.agent_name)}: ${agentStatus(agent.agent_status)}`,
      )
      .join("\n");
  return output;
}

/** What a tool gave back: plain text, content blocks, Codex command chunks, or a value as JSON. */
export function toolOutcome(output: unknown): ToolOutcome {
  const blocks =
    typeof output === "string"
      ? [{ text: output }]
      : Array.isArray(output)
        ? output.map(fields)
        : Array.isArray(fields(output).content)
          ? (fields(output).content as unknown[]).map(fields)
          : output == null
            ? []
            : [{ text: JSON.stringify(output, null, 2) }];
  const texts: string[] = [];
  const printed: string[] = [];
  const exits: number[] = [];
  const images: string[] = [];
  for (const block of blocks) {
    const source = fields(block.source);
    if (typeof block.text === "string") {
      texts.push(block.text);
      // Codex reports each command of a script as a JSON chunk.
      const chunk = codexChunk(block.text);
      if (chunk) {
        printed.push(chunk.output);
        if (chunk.exit !== undefined) exits.push(chunk.exit);
      }
    } else if (typeof source.data === "string")
      images.push(`data:${text(source.media_type)};base64,${source.data}`);
    else if (block.type === "image" && typeof block.data === "string")
      images.push(`data:${text(block.mimeType)};base64,${block.data}`);
    else if (text(block.image_url).startsWith("data:"))
      images.push(text(block.image_url));
    else if (typeof block.tool_name === "string") texts.push(block.tool_name);
    else texts.push(JSON.stringify(block, null, 2));
  }
  let all = texts
    .join("\n")
    // Codex scripts open with a header; its web results carry citation marks.
    .replace(/^Script completed\nWall time [\d.]+ seconds\nOutput:\n*/, "")
    .replace(/\ue200[^\ue201]*\ue201/g, "");
  // Codex heads a command's output with its chunk, how long it took and how it ended.
  const ran =
    /^(?:Chunk ID: \w+\n)?Wall time: [\d.]+ seconds\nProcess exited with code (\d+)\n(?:Original token count: \d+\n)?Output:\n?/.exec(
      all,
    );
  if (ran) {
    exits.push(Number(ran[1]));
    all = all.slice(ran[0].length);
  }
  let timedOut = /^Command timed out\b/.test(all.trimStart());
  // Claude Code writes a failed command's exit code first, pi last.
  const exit =
    /^Exit code (\d+)\n?/.exec(all) ??
    /\n*Command exited with code (\d+)\s*$/.exec(all);
  if (exit) {
    exits.push(Number(exit[1]));
    all = all.replace(exit[0], "");
  }
  const late = /\n*Command timed out after [^\n]+\s*$/.exec(all);
  if (late) {
    timedOut = true;
    all = all.slice(0, late.index);
  }
  if (all.trim() === "(no output)") all = "";
  return {
    text: (printed.length ? printed.join("\n") : all).trimEnd(),
    images,
    exit: exits.find((code) => code !== 0) ?? exits.at(-1),
    denied: DENIED.test(all.trimStart()),
    timedOut,
  };
}

function codexChunk(value: string) {
  const trimmed = value.trim();
  if (!trimmed.startsWith("{")) return undefined;
  try {
    const parsed = fields(JSON.parse(trimmed));
    const chunk = parsed.value ? fields(parsed.value) : parsed;
    if (typeof chunk.output !== "string") return undefined;
    return {
      output: chunk.output,
      exit: typeof chunk.exit_code === "number" ? chunk.exit_code : undefined,
    };
  } catch {
    return undefined;
  }
}

/** A text's lines: the newline that ends the last one starts no line after it. */
const linesOf = (text: string) =>
  text ? (text.endsWith("\n") ? text.slice(0, -1) : text).split("\n") : [];

/** How many lines an edit adds and removes, for its one-line summary. */
export function changeCount(changes: TextChange[]) {
  return changes.reduce(
    (sum, change) => ({
      added: sum.added + linesOf(change.after).length,
      removed: sum.removed + linesOf(change.before).length,
    }),
    { added: 0, removed: 0 },
  );
}

/** How many lines a patch adds and removes, its files' `---`/`+++` headers apart. */
export function patchCount(patch: string) {
  const rows = patch
    .split("\n")
    .filter((row) => !/^(?:\+\+\+|---)(?: |$)/.test(row));
  return {
    added: rows.filter((row) => row.startsWith("+")).length,
    removed: rows.filter((row) => row.startsWith("-")).length,
  };
}

/** One line of a change: kept as it was, added, or removed. */
export interface DiffLine {
  kind: "same" | "added" | "removed";
  text: string;
}

/**
 * A change line by line: the lines both sides keep, and in between what went and what came.
 * Past a size a full comparison would take too long, so it shows all that went, then all that came.
 */
export function diffLines(before: string, after: string): DiffLine[] {
  const a = linesOf(before);
  const b = linesOf(after);
  if (a.length * b.length > 250_000)
    return [
      ...a.map((line) => ({ kind: "removed" as const, text: line })),
      ...b.map((line) => ({ kind: "added" as const, text: line })),
    ];
  // Longest common subsequence, from the end, so the walk below reads forward.
  const keep = Array.from({ length: a.length + 1 }, () =>
    new Array<number>(b.length + 1).fill(0),
  );
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      keep[i]![j] =
        a[i] === b[j]
          ? keep[i + 1]![j + 1]! + 1
          : Math.max(keep[i + 1]![j]!, keep[i]![j + 1]!);
  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      lines.push({ kind: "same", text: a[i]! });
      i++;
      j++;
    } else if (
      i < a.length &&
      (j === b.length || keep[i + 1]![j]! >= keep[i]![j + 1]!)
    ) {
      lines.push({ kind: "removed", text: a[i]! });
      i++;
    } else {
      lines.push({ kind: "added", text: b[j]! });
      j++;
    }
  }
  return lines;
}

/** What starts a line of Markdown: a heading, a list's mark, a rule. */
const BLOCK_MARK = /^(?:#{1,6}|[-*]|:?-{3,}:?|\*{3,}|_{3,})$/;
/** Where a fence opened or closed a block of code. */
const FENCE = "\u0001";

/**
 * A message's first line as plain words, for a one-line preview: no Markdown marks. A line
 * joined from several, as a session's latest words in one line, loses the marks its lines
 * began with too: each is a pause, and a table reads cell after cell.
 */
export function plainLine(text: string) {
  const code: string[] = [];
  const line = (text.split("\n").find((row) => row.trim()) ?? "")
    .replace(/^\s*(?:>\s*|\+\s+|\d+[.)]\s+)/, "")
    .replace(/```\S*/g, ` ${FENCE} `)
    // Code keeps its words as written: no mark in it is Markdown's.
    .replace(/`([^`]+)`/g, (_, words: string) => `\0${code.push(words) - 1}\0`)
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/\*(\S(?:.*?\S)?)\*/g, "$1")
    .replace(/~~(.+?)~~/g, "$1")
    // Marks a cut left without their pair.
    .replace(/`|\*\*/g, "");
  // A table: a row of cells, or rows the line joined, with the row under its head.
  const table = /^\s*\|.*\|\s*$/.test(line) || /\|\s*:?-{3,}:?\s*\|/.test(line);
  const words: string[] = [];
  let pause = false;
  for (const word of (table ? line.replaceAll("|", " | ") : line).split(
    /\s+/,
  )) {
    if (!word) continue;
    if (word === FENCE || BLOCK_MARK.test(word) || (table && word === "|")) {
      pause = words.length > 0;
      continue;
    }
    if (pause && !/[.,:;!?]$/.test(words.at(-1)!)) words.push("·");
    pause = false;
    words.push(word);
  }
  return words
    .join(" ")
    .replace(/\0(\d+)\0/g, (_, at: string) => code[Number(at)]!);
}

const host = (url: string) => {
  try {
    const { host, pathname } = new URL(url);
    return host + pathname.replace(/\/$/, "");
  } catch {
    return url;
  }
};

const firstLine = (value: unknown) => text(value).split("\n")[0]?.trim();
/**
 * Tools without a kind of their own, by name, in words: what they do now and once done, and
 * what they work on. The ones agents call most.
 */
const WORDS: Record<
  string,
  [now: string, done: string, on?: (args: Record<string, unknown>) => unknown]
> = {
  browser_batch: [
    "Using the browser",
    "Used the browser",
    (args) =>
      Array.isArray(args.actions)
        ? args.actions
            .map((step) => {
              const each = fields(step);
              return text(fields(each.input).action) || text(each.name);
            })
            .filter(Boolean)
            .join(", ")
            .replaceAll("_", " ")
        : undefined,
  ],
  computer: [
    "Using the browser",
    "Used the browser",
    (args) => text(args.action).replaceAll("_", " "),
  ],
  javascript_tool: [
    "Running JavaScript",
    "Ran JavaScript",
    (args) => firstLine(args.text),
  ],
  navigate: ["Opening", "Opened", (args) => args.url && host(text(args.url))],
  find: ["Finding", "Found", (args) => args.query],
  tabs_context_mcp: ["Reading the tabs", "Read the tabs"],
  tabs_create_mcp: ["Opening a tab", "Opened a tab"],
  tabs_close_mcp: ["Closing a tab", "Closed a tab"],
  get_page_text: ["Reading the page", "Read the page"],
  read_page: ["Reading the page", "Read the page"],
  read_console_messages: [
    "Reading the console",
    "Read the console",
    (args) => args.pattern,
  ],
  read_network_requests: ["Reading the network", "Read the network"],
  form_input: ["Filling a field", "Filled a field"],
  resize_window: ["Resizing the window", "Resized the window"],
  ask_wiki_question: [
    "Asking DeepWiki",
    "Asked DeepWiki",
    (args) => args.question,
  ],
  ask_question: ["Asking DeepWiki", "Asked DeepWiki", (args) => args.question],
  ios_screenshot: ["Taking a screenshot", "Took a screenshot"],
  screenshot: ["Taking a screenshot", "Took a screenshot"],
  tap: ["Tapping", "Tapped", (args) => args.text],
  input_text: ["Typing", "Typed", (args) => args.text],
  execute_in_app: [
    "Running in the app",
    "Ran in the app",
    (args) => firstLine(args.expression ?? args.code),
  ],
  sleep: [
    "Waiting",
    "Waited",
    (args) =>
      typeof args.duration_ms === "number" &&
      `${Math.round(args.duration_ms / 1000)}s`,
  ],
  js: [
    "Running JavaScript",
    "Ran JavaScript",
    (args) => text(args.title) || firstLine(args.code),
  ],
  ToolSearch: [
    "Loading tools",
    "Loaded tools",
    (args) => text(args.query).replace(/^select:/, ""),
  ],
  Skill: ["Using a skill", "Used a skill", (args) => args.skill],
  // Claude Code's own.
  BashOutput: ["Reading a command's output", "Read a command's output"],
  TaskOutput: ["Reading a task's output", "Read a task's output"],
  KillShell: ["Stopping a command", "Stopped a command"],
  ExitPlanMode: ["Proposing a plan", "Proposed a plan"],
  EnterPlanMode: ["Starting to plan", "Started to plan"],
  ListMcpResources: [
    "Listing MCP resources",
    "Listed MCP resources",
    (args) => args.server,
  ],
  ReadMcpResource: [
    "Reading an MCP resource",
    "Read an MCP resource",
    (args) => args.uri,
  ],
  NotebookEdit: [
    "Editing a notebook",
    "Edited a notebook",
    (args) => args.notebook_path,
  ],
  TaskCreate: ["Adding a task", "Added a task", (args) => args.subject],
  TaskGet: ["Reading a task", "Read a task", (args) => args.taskId],
  TaskUpdate: [
    "Updating a task",
    "Updated a task",
    (args) => args.subject ?? args.status,
  ],
  TaskList: ["Listing tasks", "Listed tasks"],
  Workflow: [
    "Running a workflow",
    "Ran a workflow",
    (args) => args.title ?? args.name,
  ],
  CronCreate: ["Scheduling", "Scheduled", (args) => firstLine(args.prompt)],
  CronDelete: ["Removing a schedule", "Removed a schedule"],
  CronList: ["Listing schedules", "Listed schedules"],
  ScheduleWakeup: ["Setting a wake-up", "Set a wake-up", (args) => args.reason],
  EnterWorktree: [
    "Entering a worktree",
    "Entered a worktree",
    (args) => args.name ?? args.path,
  ],
  ExitWorktree: ["Leaving the worktree", "Left the worktree"],
  SlashCommand: ["Running a command", "Ran a command", (args) => args.command],
  PushNotification: ["Notifying you", "Notified you"],
  Artifact: [
    "Working on an artifact",
    "Worked on an artifact",
    (args) => args.title ?? args.file_path,
  ],
  ProposeGoal: [
    "Proposing a goal",
    "Proposed a goal",
    (args) => args.condition,
  ],
  ReportFindings: ["Reporting findings", "Reported findings"],
  RemoteTrigger: ["Using a trigger", "Used a trigger", (args) => args.action],
  ReadNotifications: ["Reading notifications", "Read notifications"],
  // Codex's own.
  write_stdin: [
    "Typing into a command",
    "Typed into a command",
    (args) => firstLine(args.chars),
  ],
  view_image: ["Viewing an image", "Viewed an image", (args) => args.path],
  send_message_to_user_async: ["Writing to you", "Wrote to you"],
  tool_search: ["Loading tools", "Loaded tools", (args) => args.query],
  list_mcp_resources: [
    "Listing MCP resources",
    "Listed MCP resources",
    (args) => args.server,
  ],
  read_mcp_resource: [
    "Reading an MCP resource",
    "Read an MCP resource",
    (args) => args.uri,
  ],
  current_time: ["Checking the time", "Checked the time"],
  get_context_remaining: ["Checking its context", "Checked its context"],
  new_context: ["Starting a new context", "Started a new context"],
  request_permissions: ["Asking for permissions", "Asked for permissions"],
  request_plugin_install: ["Proposing a plugin", "Proposed a plugin"],
  list_available_plugins_to_install: ["Listing plugins", "Listed plugins"],
  wait_for_environment: [
    "Waiting for the environment",
    "Waited for the environment",
  ],
  image_generation: [
    "Generating an image",
    "Generated an image",
    (args) => firstLine(args.prompt),
  ],
};

/**
 * A tool in a few words: a verb in the tense of its state ("Running", "Ran") and what it works
 * on, as plain text. `chatTitle` names the chats ZeroLux tools write in, and `agentName` the
 * agents a tool acts on, from their path or name.
 */
export function toolPhrase(
  view: ToolView,
  running: boolean,
  chatTitle?: (id: string) => string | undefined,
  agentName?: (target: string) => string | undefined,
): { verb: string; subject?: string } {
  const tense = (now: string, done: string) => (running ? now : done);
  const named = (name: string, args: unknown) => {
    // Nothing typed into it is waiting for what the command prints.
    if (name === "write_stdin" && !text(fields(args).chars))
      return { verb: tense("Waiting for a command", "Waited for a command") };
    const words = WORDS[name];
    if (!words) return undefined;
    const on = words[2]?.(fields(args));
    return {
      verb: tense(words[0], words[1]),
      subject: (typeof on === "string" && on) || undefined,
    };
  };
  switch (view.kind) {
    case "command":
      return {
        verb: tense("Running", "Ran"),
        subject: view.commands[0] ?? view.script?.split("\n")[0],
      };
    case "read":
      return { verb: tense("Reading", "Read"), subject: view.path };
    case "edit":
      return { verb: tense("Editing", "Edited"), subject: view.path };
    case "write":
      return { verb: tense("Writing", "Wrote"), subject: view.path };
    case "patch":
      return { verb: tense("Patching", "Patched"), subject: view.files[0] };
    case "search":
      return {
        verb: tense("Searching", "Searched"),
        subject: view.path ? `${view.pattern} in ${view.path}` : view.pattern,
      };
    case "web":
      return view.query
        ? {
            verb: tense("Searching the web", "Searched the web"),
            subject: view.query,
          }
        : { verb: tense("Fetching", "Fetched"), subject: host(view.url ?? "") };
    case "agent": {
      const who = view.target && (agentName?.(view.target) ?? view.target);
      switch (view.action) {
        case "start":
          return {
            verb: tense("Delegating", "Delegated"),
            subject: view.title,
          };
        case "message":
          return { verb: tense("Writing to", "Wrote to"), subject: who };
        case "task":
          return {
            verb: tense("Giving a task to", "Gave a task to"),
            subject: who,
          };
        case "wait":
          return { verb: tense("Waiting for agents", "Waited for agents") };
        case "interrupt":
          return { verb: tense("Interrupting", "Interrupted"), subject: who };
        case "close":
          return { verb: tense("Closing", "Closed"), subject: who };
        case "resume":
          return { verb: tense("Resuming", "Resumed"), subject: who };
        case "stop":
          return { verb: tense("Stopping", "Stopped"), subject: who };
        case "list":
          return {
            verb: tense("Listing agents", "Listed agents"),
            subject: who,
          };
        case "handback":
          return {
            verb: tense("Handing back", "Handed back"),
            subject: view.prompt && plainLine(view.prompt),
          };
      }
      break;
    }
    case "plan":
      return {
        verb: "Plan",
        subject: view.steps.find((step) => step.status === "active")?.text,
      };
    case "ask":
      return {
        verb: tense("Asking you", "Asked you"),
        subject: view.questions[0] && plainLine(view.questions[0].text),
      };
    case "note":
      return {
        verb: named(view.name, {})?.verb ?? view.name,
        subject: plainLine(view.text),
      };
    case "zerolux": {
      const place = (view.chat && chatTitle?.(view.chat)) || "a chat";
      const said = view.text && plainLine(view.text);
      switch (view.action) {
        case "send":
          return {
            verb: tense(`Writing in ${place}`, `Wrote in ${place}`),
            subject: said,
          };
        case "reply":
          return { verb: tense("Replying", "Replied"), subject: said };
        case "inbox":
          return { verb: tense("Reading the inbox", "Read the inbox") };
        case "thread":
          return {
            verb: tense("Opening a thread", "Opened a thread"),
            subject: view.title,
          };
        case "close":
          return {
            verb: tense("Closing a thread", "Closed a thread"),
            subject: view.chat && chatTitle?.(view.chat),
          };
        case "reload":
          return { verb: tense("Reloading", "Reloaded") };
        case "start-session":
          return {
            verb: tense("Starting a session", "Started a session"),
            subject: said,
          };
        case "read-session":
          return { verb: tense("Reading a session", "Read a session") };
        case "write-session":
          return {
            verb: tense("Writing to a session", "Wrote to a session"),
            subject: said,
          };
        case "stop-session":
          return { verb: tense("Stopping a session", "Stopped a session") };
        case "run":
          return {
            verb: tense(
              "Starting in the background",
              "Started in the background",
            ),
            subject: view.text,
          };
        case "read-run":
          return {
            verb: tense(
              "Reading a background command",
              "Read a background command",
            ),
          };
        case "stop-run":
          return {
            verb: tense(
              "Stopping a background command",
              "Stopped a background command",
            ),
          };
        case "list-runs":
          return {
            verb: tense(
              "Listing background commands",
              "Listed background commands",
            ),
          };
      }
      break;
    }
    case "mcp":
      return (
        named(view.tool, view.args) ?? {
          verb: view.tool.replaceAll("_", " "),
          subject: toolLine(view.args),
        }
      );
  }
  return (
    named(view.name, view.args) ?? {
      verb: view.name,
      subject: toolLine(view.args),
    }
  );
}

/** Looking around rather than changing things: reading a file, listing a folder, searching. */
type Exploration = "read" | "list" | "search";

const EXPLORE: Record<string, Exploration> = {
  cat: "read",
  head: "read",
  tail: "read",
  less: "read",
  bat: "read",
  nl: "read",
  wc: "read",
  sed: "read",
  ls: "list",
  tree: "list",
  find: "list",
  fd: "list",
  du: "list",
  rg: "search",
  grep: "search",
  ag: "search",
  ack: "search",
};

/** What a shell command explores, when every part of it only looks: `cd` and pipes allowed. */
function commandExploration(command: string): Exploration | undefined {
  let found: Exploration | undefined;
  for (const part of command.split(/&&|\|\||;|\|/)) {
    const words = part.trim().split(/\s+/);
    const [word = "", next] = words;
    if (!word || word === "cd") continue;
    const kind =
      word === "git" && (next === "grep" || next === "ls-files")
        ? next === "grep"
          ? "search"
          : "list"
        : word === "sed" && next !== "-n"
          ? undefined
          : EXPLORE[word];
    if (!kind) return undefined;
    found ??= kind;
  }
  return found;
}

/** What a tool explores, if it only looks around; anything that changes or runs things is not. */
export function exploration(view: ToolView): Exploration | undefined {
  if (view.kind === "read") return "read";
  if (view.kind === "search") return "search";
  if (view.kind !== "command" || !view.commands.length) return undefined;
  const kinds = view.commands.map(commandExploration);
  return kinds.every(Boolean) ? kinds[0] : undefined;
}

/** Explorations one after another, drawn as one line that opens on each of them. */
interface Explored {
  kind: "explored";
  key: string;
  tools: ToolBlock[];
}

/** A run of tools as it is listed: two or more explorations in a row fold into one line. */
export function toolItems(tools: ToolBlock[]): (ToolBlock | Explored)[] {
  const items: (ToolBlock | Explored)[] = [];
  let group: ToolBlock[] = [];
  const close = () => {
    if (group.length > 1)
      items.push({ kind: "explored", key: group[0]!.key, tools: group });
    else items.push(...group);
    group = [];
  };
  for (const tool of tools) {
    const view = toolView(tool.name, tool.input);
    const failed = () =>
      toolState(tool, view, tool.result && toolOutcome(tool.result.output)) ===
      "error";
    if (exploration(view) && !tool.result?.error && !failed()) group.push(tool);
    else {
      close();
      items.push(tool);
    }
  }
  close();
  return items;
}

/** A folded exploration in a few words: "Explored 3 files, 2 searches". */
export function exploredPhrase(tools: ToolBlock[]) {
  const running = tools.some((tool) => !tool.result && !tool.stopped);
  const files = new Set<string>();
  let reads = 0;
  let lists = 0;
  let searches = 0;
  for (const tool of tools) {
    const view = toolView(tool.name, tool.input);
    const kind = exploration(view);
    if (kind === "read" && view.kind === "read") files.add(view.path);
    else if (kind === "read") reads++;
    else if (kind === "list") lists++;
    else if (kind === "search") searches++;
  }
  const count = (n: number, one: string, many: string) =>
    n ? `${n} ${n === 1 ? one : many}` : "";
  return {
    verb: running ? "Exploring" : "Explored",
    subject: [
      count(files.size + reads, "file", "files"),
      count(lists, "folder", "folders"),
      count(searches, "search", "searches"),
    ]
      .filter(Boolean)
      .join(", "),
  };
}

/**
 * Where a tool stands: still running, stopped with its turn, refused, failed, or done. A
 * search that found nothing (exit 1) is done, not failed.
 */
export function toolState(
  tool: ToolBlock,
  view: ToolView,
  outcome: ToolOutcome | undefined,
): "running" | "stopped" | "denied" | "error" | "done" {
  if (!tool.result) return tool.stopped ? "stopped" : "running";
  if (outcome?.denied) return "denied";
  const exit = outcome?.exit ?? 0;
  const empty = exit === 1 && exploration(view) === "search";
  return tool.result.error || (exit !== 0 && !empty) || outcome?.timedOut
    ? "error"
    : "done";
}

/** The number Claude Code gave a task, from what its create answered. */
function madeTask(output: unknown): string | undefined {
  const id = fields(fields(output).task).id;
  return typeof id === "string" || typeof id === "number"
    ? String(id)
    : /#(\w+)/.exec(toolOutcome(output).text)?.[1];
}

/**
 * The plan a session has, its steps as they stand now. Written whole in one call (TodoWrite,
 * update_plan), the last one is the plan. Claude Code's tasks are made one at a time and moved
 * by their number (TaskCreate, TaskUpdate): the plan is what those calls that were answered
 * left standing. A record read from its end may begin after a task was made: that task is
 * known by its number and by what an update says of it, no more.
 */
export function latestPlan(blocks: SessionBlock[]): PlanStep[] | undefined {
  let whole: PlanStep[] | undefined;
  let tasks: Map<string, PlanStep> | undefined;
  // What an update called a task whose state is not known yet.
  const named = new Map<string, string>();
  for (const block of blocks) {
    if (block.kind !== "tool") continue;
    const view = toolView(block.name, block.input);
    if (view.kind === "plan") {
      // One its harness refused leaves the plan there was.
      if (block.result?.error) continue;
      whole = view.steps;
      tasks = undefined;
      continue;
    }
    const task = block.name === "TaskCreate" || block.name === "TaskUpdate";
    if (!task || !block.result || block.result.error) continue;
    const args = fields(block.input);
    if (block.name === "TaskCreate") {
      (tasks ??= new Map()).set(madeTask(block.result.output) ?? block.key, {
        text: text(args.subject),
        status: "pending",
      });
      continue;
    }
    const id = text(args.taskId);
    if (args.status === "deleted") {
      tasks?.delete(id);
      continue;
    }
    const known = tasks?.get(id);
    if (text(args.subject)) named.set(id, text(args.subject));
    const status =
      PLAN[text(args.status) as keyof typeof PLAN] ?? known?.status;
    if (status)
      (tasks ??= new Map()).set(id, {
        text: named.get(id) ?? known?.text ?? `#${id}`,
        status,
      });
  }
  if (!tasks) return whole;
  // By their numbers, as Claude Code lists them: one first known by an update has its place.
  const number = (id: string) => (/^\d+$/.test(id) ? Number(id) : NaN);
  return [...tasks]
    .sort(([a], [b]) => number(a) - number(b) || 0)
    .map(([, step]) => step);
}

/** A subagent's call: its work is drawn as a card of its own, not as a line among tools. */
export const isSubagent = (tool: ToolBlock) => {
  const view = toolView(tool.name, tool.input);
  return view.kind === "agent" && view.action === "start";
};

/** Tools run one after another, in a few words: "Ran 3 commands · edited 2 files · read 4 files". */
export function toolsPhrase(tools: ToolBlock[]): string {
  const count = {
    commands: 0,
    reads: 0,
    lists: 0,
    searches: 0,
    web: 0,
    messages: 0,
    tasks: 0,
    agents: 0,
    mcp: 0,
    plans: 0,
    questions: 0,
    other: 0,
  };
  const edited = new Set<string>();
  for (const tool of tools) {
    const view = toolView(tool.name, tool.input);
    // A command that only looks is what it looks at, as another harness's own tool for it is.
    const looks = exploration(view);
    if (looks)
      count[
        looks === "read" ? "reads" : looks === "list" ? "lists" : "searches"
      ]++;
    else if (view.kind === "command") count.commands++;
    else if (view.kind === "edit" || view.kind === "write")
      edited.add(view.path);
    else if (view.kind === "patch")
      view.files.forEach((file) => edited.add(file));
    else if (view.kind === "web") count.web++;
    else if (view.kind === "zerolux") count.messages++;
    else if (view.kind === "agent")
      count[view.action === "start" ? "tasks" : "agents"]++;
    else if (view.kind === "mcp") count.mcp++;
    else if (view.kind === "plan") count.plans++;
    else if (view.kind === "ask") count.questions += view.questions.length;
    else count.other++;
  }
  const part = (n: number, one: string, many: string) =>
    n ? `${n} ${n === 1 ? one : many}` : "";
  const parts = [
    part(count.commands, "command", "commands") &&
      `ran ${part(count.commands, "command", "commands")}`,
    part(edited.size, "file", "files") &&
      `edited ${part(edited.size, "file", "files")}`,
    part(count.reads, "file", "files") &&
      `read ${part(count.reads, "file", "files")}`,
    part(count.lists, "folder", "folders") &&
      `listed ${part(count.lists, "folder", "folders")}`,
    part(count.searches, "search", "searches"),
    part(count.web, "web lookup", "web lookups"),
    part(count.messages, "ZeroLux message", "ZeroLux messages"),
    part(count.tasks, "task", "tasks") &&
      `delegated ${part(count.tasks, "task", "tasks")}`,
    count.agents ? "coordinated agents" : "",
    part(count.mcp, "MCP tool", "MCP tools") &&
      `called ${part(count.mcp, "MCP tool", "MCP tools")}`,
    count.plans ? "updated the plan" : "",
    part(count.questions, "question", "questions") &&
      `asked ${part(count.questions, "question", "questions")}`,
    part(count.other, "tool", "tools") &&
      `used ${part(count.other, "tool", "tools")}`,
  ].filter(Boolean);
  const phrase = parts.join(" · ");
  return phrase && phrase[0]!.toUpperCase() + phrase.slice(1);
}
