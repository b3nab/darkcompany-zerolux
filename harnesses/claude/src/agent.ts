import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  type WriteStream,
} from "node:fs";
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import {
  createSdkMcpServer,
  tool,
  type CanUseTool,
  type ElicitationResult,
  type OnElicitation,
  type Options,
  type PermissionResult,
  type PermissionUpdate,
  type Query,
  type SDKMessage,
  type SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import {
  ChatBridge,
  ChatHttpError,
  listBackground,
  outputTail,
  posted,
  readSession,
  readBackground,
  sendSession,
  startSession,
  runInBackground,
  stopSession,
  stopBackground,
  type Batch,
  type ChatRequest,
  type HarnessChoices,
  type Sender,
} from "@zerolux/bridge";
import { z } from "zod";
import {
  ClaudeHarness,
  installedSettings,
  type ReadSettings,
} from "./harness.ts";
import { ClaudeSettings } from "./settings.ts";
import { WAKES } from "./wakes.ts";

export type StartQuery = (input: {
  prompt: AsyncIterable<SDKUserMessage>;
  options: Options;
}) => Query;

/** The chat tools ZeroLux gives an agent's session. */
const CHAT_TOOLS = [
  "mcp__zerolux__session_start",
  "mcp__zerolux__session_read",
  "mcp__zerolux__session_send",
  "mcp__zerolux__session_stop",
  "mcp__zerolux__send",
  "mcp__zerolux__thread",
  "mcp__zerolux__close_thread",
];
/** The tools every session ZeroLux runs has: commands in the background. */
const BACKGROUND_TOOLS = [
  "mcp__zerolux__background_run",
  "mcp__zerolux__background_read",
  "mcp__zerolux__background_stop",
  "mcp__zerolux__background_list",
];
const EXTENSION_TOOL = "mcp__zerolux__extension_propose";
/** What makes a folder a ZeroLux extension's. */
const EXTENSION = "zerolux-extension.toml";

interface Approval {
  id: string;
  status: string;
  decision: string | null;
  /** How far an allowed permission goes: "once", "session" or "always". */
  scope?: string | null;
  /** Why the owner denied it. */
  reason?: string | null;
  answer?: unknown;
}

/** Why a request to the owner has no answer. */
const UNANSWERED = {
  unreachable: "ZeroLux is unreachable, so the owner cannot be asked now.",
  withdrawn: "The request was withdrawn.",
  used: "The decision was already used.",
};
type Unanswered = keyof typeof UNANSWERED;

interface AskedQuestion {
  question: string;
  header?: string;
  options?: { label: string; description?: string; preview?: string }[];
  multiSelect?: boolean;
}

/**
 * How much of a command's output Claude Code is given, its end: what its own Bash tool gives
 * it inline by default.
 */
const OWN_OUTPUT = 30_000;

/**
 * A command its person ran themselves, as it is written into the session's record for Claude
 * Code to read, and for ZeroLux to show as theirs. One that printed more than Claude Code is
 * given names the file that has all of it (`whole`), as its own Bash tool does.
 */
export const ownCommand = (
  command: string,
  output: string,
  exit: number | null,
  whole?: string,
) =>
  `<zerolux-command>${JSON.stringify({ command, output, exit, ...(whole ? { whole } : {}) })}</zerolux-command>`;

/**
 * Ends a command and all it started. A group is ended as one where there are groups; Windows
 * ends a process alone, so its own tool ends the tree under it.
 */
function endTree(child: ChildProcess) {
  if (!child.pid) return void child.kill();
  if (process.platform !== "win32") return void process.kill(-child.pid);
  spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
    stdio: "ignore",
    windowsHide: true,
  }).on("error", () => child.kill());
}

/** The session's input: what the runner writes reaches Claude Code in order. */
class Input implements AsyncIterable<SDKUserMessage> {
  private queue: SDKUserMessage[] = [];
  private wake?: () => void;
  private closed = false;
  get empty() {
    return this.queue.length === 0;
  }
  push(message: SDKUserMessage) {
    this.queue.push(message);
    this.wake?.();
  }
  close() {
    this.closed = true;
    this.wake?.();
  }
  async *[Symbol.asyncIterator]() {
    for (;;) {
      const next = this.queue.shift();
      if (next) yield next;
      else if (this.closed) return;
      else await new Promise<void>((resolve) => (this.wake = resolve));
    }
  }
}

/**
 * A Claude Code session ZeroLux runs. Every chat message reaches it at once: the person's as
 * their own input, other agents' marked as not the person's. A turn one chat opened asks the
 * owner in that chat.
 */
export class ClaudeAgent {
  readonly bridge: ChatBridge;
  private input = new Input();
  private query?: Query;
  /**
   * The native session closed to start again: at a retained message (`before`), or, for its
   * first input, as a new native session from nothing (`native`).
   */
  private replacing?: {
    before?: string;
    native?: string;
    ready: ReturnType<typeof Promise.withResolvers<void>>;
  };
  private closing = false;
  /** The last rate-limit event of the session's account. */
  private rateLimit?: SDKMessage;
  private dispatchEnabled = true;
  readonly settings = new ClaudeSettings(() => this.query);
  /** What it holds besides its words, and the changes it takes. */
  readonly harness: ClaudeHarness;
  private state: "idle" | "running" | "requires_action" = "idle";
  /** The batch of that chat the turn read first: its permission requests belong to it. */
  private turnDelivery?: string;
  /**
   * The chat messages the runner wrote and no turn has consumed yet, in order. The session
   * takes input in order, so an echoed ID settles everything before it.
   */
  private written: { id: string; batch: boolean }[] = [];
  /** Approvals awaiting the owner's decision, by ID. */
  private waiting = new Map<string, (approval: Approval) => void>();
  /** Approval receipts ZeroLux has not confirmed: sent again at every sync, never dropped. */
  private approvalReceipts = new Map<string, "delivered" | "resolved">();
  /** The commands and subagents the running turn waits on, by task. */
  private foreground = new Set<string>();
  /**
   * Whether something it set itself (a schedule, a loop) is to wake it: that lives in its
   * process alone. Claude Code says so as a turn ends; unknown until then, once it may.
   */
  private wakes?: boolean;
  /** Whether it ever set any. */
  private everWakes?: boolean;
  /** Those moved to the background for the person's words: their Interrupt still stops them. */
  private movedAside = new Set<string>();

  constructor(
    private readonly session: { nativeSessionId: string; workspace: string },
    private readonly request: ChatRequest,
    holds: {
      /** What its person chose for it, as ZeroLux kept it. */
      choices?: HarnessChoices;
<<<<<<< HEAD
=======
      /** What they allowed for as long as the session lasts. */
      rules?: PermissionUpdate[];
>>>>>>> origin/main
      settings?: ReadSettings;
      version?: () => Promise<string>;
      /** Where all a command of its person's printed is kept, when it is long. */
      kept?: string;
    } = {},
  ) {
    this.kept = holds.kept;
    this.harness = new ClaudeHarness(
      {
        query: () => this.query,
        folder: () => session.workspace,
        settings: holds.settings ?? installedSettings,
        version: holds.version ?? (async () => ""),
        aside: () => this.aside(),
        own: () =>
          [...this.own].map(([id, { command }]) => ({
            id,
            name: command,
            own: true,
          })),
        stopOwn: (id) => this.stopOwn(id),
        changed: () => this.tellHarness(),
      },
      holds.choices,
<<<<<<< HEAD
=======
      holds.rules,
>>>>>>> origin/main
    );
    this.bridge = new ChatBridge(
      {
        harness: "claude-code",
        // The native session it runs now: an edited first input starts another.
        get nativeSessionId() {
          return session.nativeSessionId;
        },
        // Where it is now: Claude Code moves a session between folders (`/cd`, a worktree),
        // ZeroLux follows it, and its next start runs there.
        get workspace() {
          return session.workspace;
        },
        moved: (workspace) => {
          session.workspace = workspace;
        },
        idle: () => this.state === "idle" && this.input.empty,
        send: (batches) => this.send(batches),
        abort: () => void this.query?.interrupt(),
        notify: (text) => console.error(`[zerolux] ${text}`),
        liveLost: () => this.reportOpenWork(),
      },
      request,
    );
  }

  /**
   * Runs the session until its input closes. `resume` continues its saved transcript; `chat`
   * gives an agent's session its chat tools.
   */
  async run(start: StartQuery, options: Options, resume: boolean, chat = true) {
    let before: string | undefined;
    for (;;) {
      const replacement = this.replacing;
      try {
        this.query = start({
          prompt: this.input,
          options: {
            ...options,
            ...this.harness.launch(),
            cwd: this.session.workspace,
            ...(resume
              ? { resume: this.session.nativeSessionId }
              : { sessionId: this.session.nativeSessionId }),
            ...(before ? { resumeSessionAt: before } : {}),
            // As each turn ends, Claude Code says what it set to wake this session later.
            hooks: {
              Stop: [
                {
                  hooks: [
                    async (input) => {
                      if (
                        input.hook_event_name === "Stop" &&
                        input.session_crons
                      )
                        this.wakes = input.session_crons.length > 0;
                      return {};
                    },
                  ],
                },
              ],
            },
            canUseTool: this.canUseTool,
            onElicitation: this.onElicitation,
            includePartialMessages: true,
            // A checkpoint of the files before each of the owner's messages, to rewind them.
            enableFileCheckpointing: true,
            mcpServers: { zerolux: this.tools(chat) },
            // ZeroLux's own tools: never held for a permission check.
            allowedTools: [
              ...(options.allowedTools ?? []),
              ...BACKGROUND_TOOLS,
              ...(this.makesExtension() ? [EXTENSION_TOOL] : []),
              ...(chat ? CHAT_TOOLS : []),
            ],
          },
        });
        if (replacement) {
          await this.query.initializationResult();
          await this.harness.restore();
          this.replacing = undefined;
          replacement.ready.resolve();
        }
        for await (const message of this.query) this.handle(message);
      } catch (error) {
        if (replacement && this.replacing === replacement) {
          this.replacing = undefined;
          replacement.ready.reject(error);
          throw error;
        }
        if (!this.replacing) throw error;
      }
      if (this.closing || !this.replacing) return;
      before = this.replacing.before;
      // A new native session has no transcript yet: it starts under its own ID.
      resume = this.replacing.native === undefined;
      this.input = new Input();
      this.state = "idle";
      this.foreground.clear();
      this.movedAside.clear();
      this.turnDelivery = undefined;
      this.streaming = undefined;
      this.invalidateUsage();
      const live = this.settings.values();
      options = {
        ...options,
        ...(live.model ? { model: live.model } : {}),
        ...(live.effort ? { effort: live.effort as Options["effort"] } : {}),
        ...(live.permission_mode
          ? {
              permissionMode: live.permission_mode as Options["permissionMode"],
            }
          : {}),
      };
    }
  }

  /**
   * Reopen the same native ID at its retained parent, then send the edited input once. The
   * first input has no parent: Claude then starts a new native session, `native`, from
   * nothing, and the edited input is its first. The previous one stays as Claude saved it.
   */
  async editInput(before: string | null, text: string, native?: string) {
    if (!this.query || this.closing || this.replacing)
      throw new Error("Claude is not ready to edit this input");
    if (before === null ? !native : !before || native !== undefined)
      throw new Error("Claude did not record a parent for this input");
    await this.bridge.pauseInput();
    try {
      // Accepted queued work and pending approvals must not be silently lost by closing the query.
      if (
        this.ownerQueue.length ||
        this.written.length ||
        !this.input.empty ||
        this.waiting.size
      )
        throw new Error("Claude still has pending input or approvals");
      const ready = Promise.withResolvers<void>();
      this.replacing = before === null ? { native, ready } : { before, ready };
      // ZeroLux names the new session already: what is read from it from now on is the new one's.
      if (native) this.session.nativeSessionId = native;
      this.input.close();
      this.query.close();
      await ready.promise;
      if (this.closing)
        throw new Error("Claude stopped before the correction could be sent");
      await this.writeOwnerInput(text, "steer", [], true);
    } finally {
      if (!this.closing) this.bridge.resumeInput();
    }
  }

  /** Working on a turn, or input still waiting for one. */
  get busy() {
    return (
      this.state !== "idle" ||
      !this.input.empty ||
      this.written.length > 0 ||
      this.ownerQueue.length > 0
    );
  }

  /**
   * Accepted input, unread messages and unconfirmed output must survive an update, and so
   * must a command of its person's that still runs: its end is written by this runner.
   */
  get updateReady() {
<<<<<<< HEAD
    return (
      !this.busy &&
      this.own.size === 0 &&
      this.recording === 0 &&
      !this.bridge.busy &&
      !this.bridge.syncing &&
      this.waiting.size === 0 &&
      this.approvalReceipts.size === 0
    );
=======
    return this.settled && !this.bridge.syncing;
  }

  /** The same, though a reading of its chats may be under way: one that ends by itself. */
  private get settled() {
    return this.held === undefined;
  }

  private get held() {
    if (this.busy) return "work";
    if (this.own.size > 0 || this.recording > 0) return "a command";
    if (this.bridge.busy) return "chat messages";
    if (this.waiting.size > 0) return "a request";
    if (this.approvalReceipts.size > 0) return "an answered request";
    return undefined;
  }

  /**
   * What would be lost with this process if its session rested now; none when it may. Beside
   * what an update waits for: work beside the turns, and what it set itself to wake it.
   */
  get awake() {
    if (this.held) return this.held;
    if (this.harness.beside) return "work beside it";
    if (this.wakes ?? this.everWakes) return "a wake-up";
    return undefined;
  }

  get restReady() {
    return !this.awake && !this.bridge.syncing && this.wakes === false;
  }

  /** What its transcript says of it, for one that has ended no turn since it started. */
  async knowWakes(ever: () => Promise<boolean>) {
    if (this.wakes !== undefined) return;
    this.everWakes ??= await ever();
    if (!this.everWakes) this.wakes ??= false;
>>>>>>> origin/main
  }

  /** Pause only new deliveries. Already accepted work and its approvals keep running. */
  async prepareUpdate() {
    await this.bridge.pauseInput();
    // Flush replies and receipts even when no new LiveKit event arrives.
    await this.refresh();
    return this.updateReady;
  }

  /** Startup configuration must be confirmed before any queued owner input is admitted. */
  setDispatchEnabled(enabled: boolean) {
    this.dispatchEnabled = enabled;
  }

  /** ZeroLux changed: new messages, an approval decided, the link stopped. */
  async refresh() {
    if (!this.dispatchEnabled) return;
    await Promise.all([
      this.bridge.invalidate(),
      this.decisions(),
      this.sendApprovalReceipts(),
    ]);
  }

  close() {
    this.closing = true;
    this.stopOwn();
    clearTimeout(this.telling);
    this.replacing?.ready.reject(new Error("Claude stopped during the edit"));
    this.replacing = undefined;
    this.invalidateUsage();
    this.input.close();
    this.query?.close();
    for (const resolve of this.waiting.values())
      resolve({ id: "", status: "resolved", decision: null });
    this.waiting.clear();
  }

  /** Every message reaches the session at once, its envelope naming its author and chat. */
  private send(batches: Batch[]) {
    for (const { content, id, from } of batches) this.write(content, id, from);
    if (batches.some(({ from }) => from.kind === "owner")) this.makeRoom();
  }

  private write(content: string, uuid: string, from: Sender) {
    this.written.push({ id: uuid, batch: true });
    this.input.push({
      type: "user",
      // The ID comes back on the turn that consumed it: then the batch is read.
      uuid: uuid as SDKUserMessage["uuid"],
      session_id: "",
      parent_tool_use_id: null,
      message: { role: "user", content },
      // A leading "/" or "@" in a chat message is text, never a command or a file.
      client_composed: true,
      // The person's words are theirs; another agent's are not the person's.
      ...(from.kind === "owner"
        ? { origin: { kind: "human" as const } }
        : { isSynthetic: true }),
      // While the session works, it joins the turn after the tools in progress.
      priority: "next",
    });
  }

  /**
   * The person wrote while the turn waits on commands or subagents: they go on in the
   * background, as Ctrl+B does in the terminal, so the turn's next step reads the person's
   * words, and each one's result reaches the session when it ends.
   */
  private makeRoom() {
    if (!this.query || !this.foreground.size) return;
    const moving = [...this.foreground];
    for (const id of moving) this.movedAside.add(id);
    void this.query.backgroundTasks().catch(() => {
      // Background tasks are off for this session: the words wait for the tools.
      for (const id of moving) this.movedAside.delete(id);
    });
  }

  /**
   * What the running turn waits on goes on beside it because its person says so, as Ctrl+B
   * does in the terminal: the turn goes on, and each one is theirs to stop by itself.
   */
  private async aside() {
    if (!this.query) throw new Error("The session is not running");
    await this.query.backgroundTasks();
  }

  private telling?: ReturnType<typeof setTimeout>;

  /** Its harness holds something else now: ZeroLux is told once for what changes together. */
  private tellHarness() {
    this.telling ??= setTimeout(() => {
      this.telling = undefined;
      const id = this.bridge.sessionId;
      if (!id || this.closing) return;
      // A kernel from before this hears nothing of it: whoever looks reads it again.
      void this.bridge
        .call(`/chat/sessions/${encodeURIComponent(id)}/harness`, {})
        .catch(() => {});
    }, 100);
  }

  /** What the running turn waits on, as Claude Code reports its tasks. */
  private track(message: SDKMessage) {
    if (message.type !== "system") return;
    if (message.subtype === "task_started") {
      if (message.is_backgrounded === false)
        this.foreground.add(message.task_id);
    } else if (message.subtype === "task_updated") {
      const { status, is_backgrounded } = message.patch;
      const ended =
        status === "completed" || status === "failed" || status === "killed";
      if (is_backgrounded || ended) this.foreground.delete(message.task_id);
      if (ended) this.movedAside.delete(message.task_id);
    } else if (message.subtype === "task_notification") {
      this.foreground.delete(message.task_id);
      this.movedAside.delete(message.task_id);
    }
  }

  /**
   * The owner's own input, typed into this session from ZeroLux: native user input, with its
   * commands and file mentions, as in the terminal. Steered, it joins the running turn after
   * the tools in progress; queued, it waits for the turn to end; interrupting, it follows the
   * turn it stops.
   *
   * Under the ids ZeroLux keeps it by, it is in this runner's memory alone until the session
   * takes it: whether it is held so. Its record then names it by the first id, and the queue
   * this runner reports says it was taken. A command is not held: it may leave no input in
   * the record, and is never run twice.
   */
  async say(
    text: string,
    mode: "steer" | "queue" | "interrupt" = "steer",
    images: { path: string; media_type: string }[] = [],
    ids: string[] = [],
  ) {
    const held = ids.length > 0 && !text.trimStart().startsWith("/");
    await this.writeOwnerInput(text, mode, images, false, held ? ids : []);
    return held;
  }

  private async writeOwnerInput(
    text: string,
    mode: "steer" | "queue" | "interrupt",
    images: { path: string; media_type: string }[],
    replacement: boolean,
    ids: string[] = [],
  ) {
    // Read before anything is stopped: an image that cannot be read sends nothing.
    const attached = await Promise.all(
      images.map(async (image) => ({
        type: "image" as const,
        source: {
          type: "base64" as const,
          media_type: image.media_type as
            | "image/png"
            | "image/jpeg"
            | "image/gif"
            | "image/webp",
          data: Buffer.from(await readFile(image.path)).toString("base64"),
        },
      })),
    );
    if (mode === "interrupt") await this.interrupt();
    const uuid = ids[0] ?? randomUUID();
    this.ownerQueue.push({
      id: uuid,
      kept: ids.length > 0,
      text: text.trim() || attached.map(() => "[image]").join(" "),
      replacement,
    });
    if (!replacement) this.reportQueue();
    this.input.push({
      type: "user",
      uuid: uuid as SDKUserMessage["uuid"],
      session_id: "",
      parent_tool_use_id: null,
      message: {
        role: "user",
        content: attached.length
          ? [
              ...attached,
              ...(text.trim() ? [{ type: "text" as const, text }] : []),
            ]
          : text,
      },
      origin: { kind: "human" },
      priority: mode === "queue" ? "later" : "next",
    });
    if (mode === "steer") this.makeRoom();
  }

  /** The files as they were before one of the session's user messages; `dryRun` only says. */
  async rewindFiles(messageId: string, dryRun: boolean) {
    if (!this.query) throw new Error("The session is not running");
    return this.query.rewindFiles(messageId, { dryRun });
  }

  /**
   * The account's plan, as this session's Claude Code reads it: who it is, the plan's usage
   * windows (without scanning local transcripts) and the last rate-limit event it heard.
   */
  async usage() {
    if (!this.query) throw new Error("The session is not running");
    const [account, usage] = await Promise.all([
      this.query.accountInfo(),
      this.query.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({
        skipBehaviors: true,
      }),
    ]);
    return { account, usage, rate_limit: this.rateLimit ?? null };
  }

  /** Claude Code's commands and skills, as the owner types them. */
  async commands() {
    if (!this.query) return [];
    return (await this.query.supportedCommands()).map((command) => ({
      name: command.name,
      description: command.description,
      argument_hint: command.argumentHint || null,
      invoke: `/${command.name}`,
    }));
  }

  /** The commands of its person's own that run now, by what shows each as it runs. */
  private own = new Map<
    string,
    { child: ChildProcess; command: string; show(): void }
  >();
  private readonly kept?: string;
  /** Exited commands whose output file has yet to flush into the session record. */
  private recording = 0;

  /**
   * A command its person runs themselves in the session's folder, as `!` does in the
   * terminal: by this computer's shell, never by the model. What it prints shows as it
   * comes, and is written into the session's record once it ends, where Claude Code reads
   * it with what its person writes next. It starts no turn; Interrupt stops it.
   */
  runOwn(command: string) {
    if (!this.query || this.closing)
      throw new Error("The session is not running");
    const id = randomUUID();
    const item = `own:${id}`;
    const tool = {
      name: "Bash",
      input: { command, description: "Run by you" },
    };
    const child = spawn(command, {
      shell: true,
      cwd: this.session.workspace,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      // Its own group, where there are groups: what it started ends with it.
      detached: process.platform !== "win32",
    });
    let output = "";
    this.own.set(item, {
      child,
      command,
      // All of it so far, with whose it is: for a screen that was told nothing runs.
      show: () =>
        this.bridge.live({
          type: "set",
          item,
          kind: "output",
          text: output,
          tool,
        }),
    });
    // Listed beside its work, where it can be stopped while no turn runs.
    this.tellHarness();
    // All it prints, kept where its person reads it: Claude Code is given its end.
    const whole = this.kept && join(this.kept, `${id}.txt`);
    let file: WriteStream | undefined;
    let printed = 0;
    let unkept = !whole;
    const print = (text: string) => {
      printed += text.length;
      output = outputTail(output + text, OWN_OUTPUT);
      if (whole && !unkept)
        try {
          if (!file) {
            mkdirSync(this.kept!, { recursive: true, mode: 0o700 });
            file = createWriteStream(whole, { mode: 0o600 });
            file.on("error", () => (unkept = true));
          }
          file.write(text);
        } catch {
          unkept = true;
        }
      this.bridge.live({ type: "append", item, kind: "output", text });
    };
    // Shown at once, before it prints anything.
    this.bridge.live({ type: "append", item, kind: "output", text: "", tool });
    child.stdout!.setEncoding("utf8").on("data", print);
    child.stderr!.setEncoding("utf8").on("data", print);
    const ended = (exit: number | null, failure?: string) => {
      if (!this.own.delete(item)) return;
      this.recording++;
      if (failure) print(failure);
      this.bridge.live({ type: "done", item });
      this.tellHarness();
      const record = (all?: string) => {
        this.recording--;
        if (this.closing) return;
        this.input.push({
          type: "user",
          uuid: id as SDKUserMessage["uuid"],
          session_id: "",
          parent_tool_use_id: null,
          message: {
            role: "user",
            content: ownCommand(command, output, exit, all),
          },
          origin: { kind: "human" },
          // Read with what its person writes next: a command of theirs asks nothing of it.
          shouldQuery: false,
        });
      };
      if (!file) return record();
      // Written whole before the record names it; a short one is whole in the record.
      file.end(() => {
        if (printed > OWN_OUTPUT && !unkept) return record(whole);
        void rm(whole!, { force: true }).catch(() => {});
        record();
      });
    };
    child.on("error", (error) => ended(null, error.message));
    child.on("close", (exit) => ended(exit));
  }

  /** Ends the commands of its person's own that run now, or one of them; whether any did. */
  private stopOwn(id?: string) {
    const ending = [...this.own].filter(([item]) => !id || item === id);
    for (const [, { child }] of ending)
      try {
        endTree(child);
      } catch {
        /* Ended meanwhile. */
      }
    return ending.length > 0;
  }

  /**
   * Stops the turn in progress, whoever started it, what was moved aside from it for the
   * person's words, and the commands of theirs that run; the session and its context stay.
   */
  async interrupt() {
    const moved = [...this.movedAside];
    this.movedAside.clear();
    for (const id of moved) void this.query?.stopTask(id).catch(() => {});
    const own = this.stopOwn();
    if (this.state === "idle" || !this.query) return moved.length > 0 || own;
    await this.query.interrupt();
    return true;
  }

  private compacting = false;

  /** What the session has cost so far, as its last result said. */
  private cost?: number;
  private totalTokens?: number;
  private usageRevision = 0;

  /** A settings change makes any context measurement already in flight obsolete. */
  invalidateUsage() {
    this.usageRevision++;
  }

  /** How full the context is now, and the cost so far. */
  async reportUsage() {
    const revision = ++this.usageRevision;
    const query = this.query;
    if (!query) return;
    // Summary is local; an unavailable counter must not stall confirmed settings.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const usage = await Promise.race([
      Promise.resolve()
        .then(() => query.getContextUsage({ detail: "summary" }))
        .catch(() => undefined),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), 5000);
      }),
    ]).finally(() => clearTimeout(timer));
    if (revision !== this.usageRevision || query !== this.query) return;
    this.bridge.live({
      type: "usage",
      context_tokens: usage?.totalTokens ?? null,
      context_window: usage?.maxTokens ?? null,
      ...(this.totalTokens === undefined
        ? {}
        : { total_tokens: this.totalTokens }),
      cost_usd: this.cost ?? null,
    });
  }

  /** The owner's inputs the session has not taken yet, oldest first. */
  private ownerQueue: {
    id: string;
    text: string;
    replacement: boolean;
    /** Kept by ZeroLux under this id until the session takes it. */
    kept: boolean;
  }[] = [];

  /** The owner's inputs the session took, the latest ones, by the ids ZeroLux keeps them by. */
  private taken: string[] = [];

  /** After a kernel restart the queue and running commands are shown again. */
  reportOpenWork() {
    for (const running of this.own.values()) running.show();
    this.reportQueue();
  }

  /** What this runner holds of the owner's inputs, and what the session took of them. */
  reportQueue() {
    // A replacement is the first input of the resumed branch, not work for a later turn.
    const items = this.ownerQueue.flatMap(({ id, text, replacement }) =>
      replacement ? [] : [{ id, text }],
    );
    this.bridge.live({
      type: "queue",
      items,
      ...(this.taken.length ? { taken: this.taken } : {}),
    });
  }

  /** The message being streamed, and the kind of each of its blocks. */
  private streaming?: { id: string; kinds: Map<number, "text" | "thinking"> };

  /** The session's own text and reasoning as they stream; a subagent's stay in its card. */
  private stream(message: SDKMessage) {
    if (message.type !== "stream_event" || message.parent_tool_use_id) return;
    const event = message.event;
    if (event.type === "message_start")
      this.streaming = { id: event.message.id, kinds: new Map() };
    if (!this.streaming) return;
    const item = (index: number) => `${this.streaming!.id}:${index}`;
    if (event.type === "content_block_start") {
      const type = event.content_block.type;
      if (type === "text" || type === "thinking")
        this.streaming.kinds.set(event.index, type);
    } else if (event.type === "content_block_delta") {
      const kind = this.streaming.kinds.get(event.index);
      const text =
        event.delta.type === "text_delta"
          ? event.delta.text
          : event.delta.type === "thinking_delta"
            ? event.delta.thinking
            : undefined;
      if (kind && text)
        this.bridge.live({
          type: "append",
          item: item(event.index),
          kind,
          text,
        });
    } else if (event.type === "content_block_stop") {
      if (this.streaming.kinds.delete(event.index))
        this.bridge.live({ type: "done", item: item(event.index) });
    }
  }

  private handle(message: SDKMessage) {
    this.settings.observe(message);
    this.harness.observe(message);
    this.track(message);
    if (
      message.type === "assistant" &&
      message.message?.content?.some(
        (part) => part.type === "tool_use" && WAKES.includes(part.name),
      )
    ) {
      this.wakes = undefined;
      this.everWakes = true;
    }
    if (message.type === "rate_limit_event") this.rateLimit = message;
    this.stream(message);
    if (message.type === "result") {
      this.cost = message.total_cost_usd;
      // Each result already includes earlier turns and side work. Thinking is in output.
      if (message.modelUsage) {
        this.totalTokens = Object.values(message.modelUsage).reduce(
          (total, model) =>
            total +
            model.inputTokens +
            model.outputTokens +
            model.cacheReadInputTokens +
            model.cacheCreationInputTokens,
          0,
        );
        if (this.state === "idle") void this.reportUsage();
      }
    }
    // Compacting, by itself or as asked, until Claude Code reports another status.
    if (message.type === "system" && message.subtype === "status") {
      const compacting = message.status === "compacting";
      if (compacting !== this.compacting) {
        this.compacting = compacting;
        this.bridge.live({ type: "compacting", active: compacting });
      }
      return;
    }
    if (
      message.type === "system" &&
      message.subtype === "session_state_changed"
    ) {
      const was = this.state;
      this.state = message.state;
      if (was === "idle" && message.state !== "idle")
        this.bridge.agentStarted();
      if (message.state === "idle") {
        this.streaming = undefined;
        // What it waited on in its foreground ended with it, or went on in the background.
        this.foreground.clear();
        this.bridge.live({ type: "clear" });
        // A command of its person's is in no turn: it runs on, and shows on.
        for (const running of this.own.values()) running.show();
        void this.reportUsage();
        this.turnDelivery = undefined; // The next turn asks about its own message.
        // Input written and not taken yet runs next. The session drops queued input only when
        // it ends, and so does this run.
        if (this.written.length || !this.input.empty) return;
        void this.bridge.settled().then(() => this.refresh());
      }
      return;
    }
    const consumed =
      ("user_message_uuids" in message
        ? message.user_message_uuids
        : undefined) ??
      ("user_message_uuid" in message && message.user_message_uuid
        ? [message.user_message_uuid]
        : []);
    const taken = this.ownerQueue.filter((queued) =>
      consumed.includes(queued.id),
    );
    if (taken.length) {
      this.ownerQueue = this.ownerQueue.filter(
        (queued) => !taken.includes(queued),
      );
      this.taken = [
        ...this.taken,
        ...taken.flatMap(({ id, kept }) => (kept ? [id] : [])),
      ].slice(-50);
      this.reportQueue();
    }
    for (const id of consumed) {
      // The echo lists at most 64 IDs: everything written before one was consumed too.
      const at = this.written.findIndex((w) => w.id === id);
      for (const w of at < 0 ? [] : this.written.splice(0, at + 1))
        if (w.batch) {
          this.turnDelivery ??= w.id;
          void this.bridge.read(w.id);
        }
    }
  }

  private tools(chat: boolean) {
    if (!chat)
      return createSdkMcpServer({
        name: "zerolux",
        tools: this.backgroundTools(),
      });
    return createSdkMcpServer({
      name: "zerolux",
      tools: [
        ...this.backgroundTools(),
        tool(
          "send",
          "Post to a ZeroLux chat or thread.",
          {
            chat: z.string().describe("Chat ID"),
            text: z.string().describe("Message"),
            reply_to: z.string().optional().describe("Delivery ID answered"),
          },
          async ({ chat, text, reply_to }) => ({
            content: [
              {
                type: "text",
                text: posted(await this.bridge.post(chat, text, reply_to)),
              },
            ],
          }),
        ),
        tool(
          "thread",
          "Open or join the agents' thread on a message of a chat or thread.",
          {
            chat: z.string().describe("Parent chat or thread ID"),
            on: z.string().describe("Message or delivery ID"),
            title: z.string().describe("Subject"),
            with: z.array(z.string()).optional().describe("Agent names"),
          },
          async (args) => {
            const thread = await this.bridge.openThread(
              args.chat,
              args.on,
              args.title,
              args.with ?? [],
            );
            return {
              content: [
                {
                  type: "text",
                  text: `${thread.created ? "Opened" : "Joined"} the thread ${JSON.stringify(thread.title)}: write in it with mcp__zerolux__send, chat ${JSON.stringify(thread.id)}.`,
                },
              ],
            };
          },
        ),
        tool(
          "close_thread",
          "Close a ZeroLux thread you participate in.",
          {
            chat: z.string().describe("Thread chat ID"),
          },
          async ({ chat }) => {
            const thread = await this.bridge.closeThread(chat);
            return {
              content: [
                {
                  type: "text",
                  text: `Closed the thread ${JSON.stringify(thread.title)}.`,
                },
              ],
            };
          },
        ),
        ...this.delegationTools(),
      ],
    });
  }

  /** Whether its folder is a ZeroLux extension's. */
  private makesExtension() {
    return existsSync(join(this.session.workspace, EXTENSION));
  }

  /** Commands this session runs in the background; it is told how each ends. */
  private backgroundTools() {
    const call = <T>(path: string, body?: unknown) =>
      this.bridge.call<T>(path, body);
    const reply = (value: unknown) => ({
      content: [{ type: "text" as const, text: JSON.stringify(value) }],
    });
    const session = () => {
      const id = this.bridge.sessionId;
      if (!id) throw new Error("No ZeroLux link is connected");
      return id;
    };
    return [
      tool(
        "background_run",
        "Run a command in the background, in your folder. Returns at once; when it ends, its exit code and the end of its output arrive as a message.",
        { command: z.string().describe("Shell command") },
        async ({ command }) => {
          const started = await runInBackground(call, session(), command);
          return reply({ id: started.id, status: started.status });
        },
      ),
      tool(
        "background_read",
        "A background command's status and output: from `after`, or its end.",
        {
          id: z.string().describe("Background command ID"),
          after: z.number().optional().describe("Byte offset"),
        },
        async ({ id, after }) => reply(await readBackground(call, id, after)),
      ),
      tool(
        "background_stop",
        "Stop a background command.",
        { id: z.string().describe("Background command ID") },
        async ({ id }) => {
          const stopped = await stopBackground(call, id);
          return reply({ id: stopped.id, status: stopped.status });
        },
      ),
      tool(
        "background_list",
        "Your background commands, newest first.",
        {},
        async () =>
          reply(
            (await listBackground(call, session())).map(
              ({ id, command, status, exit_code }) => ({
                id,
                command,
                status,
                exit_code,
              }),
            ),
          ),
      ),
      // Only a session in the folder of an extension offers one.
      ...(this.makesExtension()
        ? [
            tool(
              "extension_propose",
              "Offer the ZeroLux extension in your folder to the workspace's owner, who reads what it asks for and enables it.",
              {},
              async () => {
                const { extension } = await call<{
                  extension: { id: string; enabled: boolean };
                }>("/extensions/folder", { folder: this.session.workspace });
                return reply({ id: extension.id, enabled: extension.enabled });
              },
            ),
          ]
        : []),
    ];
  }

  /** Sessions this one starts, follows and steers to delegate work. */
  private delegationTools() {
    const call = <T>(path: string, body?: unknown) =>
      this.bridge.call<T>(path, body);
    const reply = (value: unknown) => ({
      content: [{ type: "text" as const, text: JSON.stringify(value) }],
    });
    return [
      tool(
        "session_start",
        "Start a session to delegate work to.",
        {
          harness: z.enum(["claude-code", "codex", "pi"]).describe("Harness"),
          prompt: z.string().describe("The work, as its first input"),
          workspace: z
            .string()
            .optional()
            .describe("Absolute folder; yours by default"),
          model: z.string().optional().describe("Model"),
          effort: z.string().optional().describe("Effort"),
        },
        async ({ harness, prompt, workspace, model, effort }) => {
          const session = await startSession(call, {
            harness,
            prompt,
            workspace: workspace ?? this.session.workspace,
            model,
            effort,
          });
          return reply({ id: session.id, title: session.title });
        },
      ),
      tool(
        "session_read",
        "Read a delegated session: its state and last answer.",
        { id: z.string().describe("Session ID") },
        async ({ id }) => reply(await readSession(call, id)),
      ),
      tool(
        "session_send",
        "Write to a delegated session.",
        {
          id: z.string().describe("Session ID"),
          text: z.string().describe("Message"),
          mode: z
            .enum(["steer", "queue", "interrupt"])
            .optional()
            .describe("While it works: into its turn, after it, or instead"),
        },
        async ({ id, text, mode }) => {
          await sendSession(call, id, text, mode);
          return reply({ sent: true });
        },
      ),
      tool(
        "session_stop",
        "Stop a delegated session.",
        { id: z.string().describe("Session ID") },
        async ({ id }) => {
          await stopSession(call, id);
          return reply({ stopped: true });
        },
      ),
    ];
  }

  /**
   * Claude Code asks before a tool runs: the owner decides in ZeroLux, whatever started the
   * turn. Nothing runs until then; a cancelled call withdraws the request.
   */
  private canUseTool: CanUseTool = async (
    toolName,
    input,
    { signal, toolUseID, decisionReason, suggestions },
  ): Promise<PermissionResult> => {
    if (toolName === "AskUserQuestion")
      return this.askQuestions(input, toolUseID, signal);
    // Claude Code suggests the rules that would let this through again: for the session,
    // or kept in its settings.
    const rules = suggestions ?? [];
    const decided = await this.ask(
      "permission",
      toolUseID,
      `Claude Code wants to use ${toolName}`,
      {
        tool: toolName,
        input,
        ...(decisionReason ? { reason: decisionReason } : {}),
        scopes: rules.length ? ["once", "session", "always"] : ["once"],
      },
      signal,
    );
    if (typeof decided === "string")
      return { behavior: "deny", message: UNANSWERED[decided] };
    if (decided.decision !== "allow")
      return {
        behavior: "deny",
        message: decided.reason || "The owner denied this in ZeroLux.",
      };
    const updatedPermissions =
      decided.scope === "session"
        ? rules.map((rule) => ({ ...rule, destination: "session" as const }))
        : decided.scope === "always"
          ? rules.map((rule) =>
              rule.destination === "session"
                ? { ...rule, destination: "localSettings" as const }
                : rule,
            )
          : undefined;
    // Its process may be let go while the session lasts: the next one is told of them.
    if (decided.scope === "session" && updatedPermissions)
      this.harness.allow(updatedPermissions);
    return {
      behavior: "allow",
      updatedInput: input,
      ...(updatedPermissions ? { updatedPermissions } : {}),
    };
  };

  /** Claude Code's questions go to the owner as they are; the answers come back as its own. */
  private async askQuestions(
    input: Record<string, unknown>,
    toolUseID: string,
    signal: AbortSignal,
  ): Promise<PermissionResult> {
    const asked = (input.questions ?? []) as AskedQuestion[];
    const decided = await this.ask(
      "question",
      toolUseID,
      asked.length === 1 ? asked[0]!.question : "Claude Code asks you",
      {
        questions: asked.map((q) => ({
          id: q.question,
          header: q.header ?? null,
          question: q.question,
          options: (q.options ?? []).map((o) => ({
            label: o.label,
            description: o.description ?? null,
            preview: o.preview ?? null,
          })),
          multiple: q.multiSelect === true,
          // Claude Code always offers its own free answer besides the options.
          other: true,
        })),
      },
      signal,
    );
    if (typeof decided === "string")
      return { behavior: "deny", message: UNANSWERED[decided] };
    const answers = (decided.answer as { answers?: Record<string, string[]> })
      ?.answers;
    if (!answers)
      return { behavior: "deny", message: "The owner declined to answer." };
    return {
      behavior: "allow",
      updatedInput: {
        ...input,
        answers: Object.fromEntries(
          Object.entries(answers).map(([q, values]) => [q, values.join(", ")]),
        ),
      },
    };
  }

  /** An MCP server's form or link goes to the owner; the reply is the owner's answer. */
  private onElicitation: OnElicitation = async (
    request,
    { signal, requestId },
  ): Promise<ElicitationResult> => {
    const decided = await this.ask(
      "form",
      `elicitation:${requestId}`,
      `${request.serverName} asks: ${request.message}`,
      {
        server: request.serverName,
        message: request.message,
        mode: request.mode ?? "form",
        ...(request.requestedSchema ? { schema: request.requestedSchema } : {}),
        ...(request.url ? { url: request.url } : {}),
      },
      signal,
    );
    if (typeof decided === "string") return { action: "cancel" };
    return decided.answer as ElicitationResult;
  };

  /**
   * One request to the owner: the decided request, dispatched once, or why there is none.
   * A restarted runner asking again gets the same request back.
   */
  private async ask(
    kind: "permission" | "question" | "form",
    nativeRequestId: string,
    summary: string,
    details: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<Approval | Unanswered> {
    if (signal.aborted) return "withdrawn";
    const created = await this.request<{ approval: Approval }>(
      "/chat/approvals",
      {
        id: randomUUID(),
        // The chat message that started the turn, if one did.
        delivery_id: this.turnDelivery ?? null,
        native_request_id: nativeRequestId,
        kind,
        summary,
        details,
      },
    ).catch(() => undefined);
    if (!created) return "unreachable";
    const decided = await this.decision(created.approval, signal);
    if (decided.status !== "decided") {
      await this.receipt(created.approval.id, "resolved");
      return "withdrawn";
    }
    try {
      await this.request(
        `/chat/approvals/${encodeURIComponent(decided.id)}/dispatch`,
        {},
      );
    } catch (error) {
      // Someone else applied it: never twice.
      if (error instanceof ChatHttpError && error.status === 409) return "used";
      throw error;
    }
    // Returning it applies it: Claude Code receives it with this call's result.
    void this.receipt(decided.id, "delivered");
    return decided;
  }

  private decision(approval: Approval, signal: AbortSignal) {
    if (approval.status !== "pending") return Promise.resolve(approval);
    // Cancelled while the request was being created: no listener would ever hear it.
    if (signal.aborted)
      return Promise.resolve({ ...approval, status: "withdrawn" });
    return new Promise<Approval>((resolve) => {
      const done = (value: Approval) => {
        this.waiting.delete(approval.id);
        signal.removeEventListener("abort", abort);
        resolve(value);
      };
      const abort = () => done({ ...approval, status: "withdrawn" });
      signal.addEventListener("abort", abort, { once: true });
      this.waiting.set(approval.id, done);
      void this.decisions();
    });
  }

  /** The owner's decisions on this session's pending requests. */
  private async decisions() {
    if (!this.waiting.size) return;
    const { approvals } = await this.request<{ approvals: Approval[] }>(
      "/chat/approvals",
    ).catch(() => ({ approvals: [] as Approval[] }));
    for (const approval of approvals)
      if (approval.status !== "pending")
        this.waiting.get(approval.id)?.(approval);
  }

  private receipt(id: string, status: "delivered" | "resolved") {
    this.approvalReceipts.set(id, status);
    return this.sendApprovalReceipts();
  }

  private async sendApprovalReceipts() {
    for (const [id, status] of [...this.approvalReceipts]) {
      try {
        await this.request(
          `/chat/approvals/${encodeURIComponent(id)}/receipt`,
          { status },
        );
      } catch (error) {
        // Unreachable or being rebound: kept for the next sync. A refusal is final.
        if (!(error instanceof ChatHttpError) || error.status >= 500) return;
      }
      if (this.approvalReceipts.get(id) === status)
        this.approvalReceipts.delete(id);
    }
  }
}
