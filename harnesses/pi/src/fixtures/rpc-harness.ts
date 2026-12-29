// Stock-pi-shaped fixture: actual extension/control/bridge, deterministic native execution.
// Only used with a temporary HOME and a session allocated by the test kernel. No model/API.
import {
  appendFileSync,
  existsSync,
  readFileSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { EventEmitter } from "node:events";
import {
  getAgentDir,
  SessionManager,
  SettingsManager,
  VERSION,
  type ExtensionAPI,
  type ExtensionCommandContext,
  type ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import chatExtension from "../chat-extension.ts";
if (process.argv.includes("--version")) {
  console.log(VERSION);
  process.exit(0);
}
const root = realpathSync(process.env.HOME!);
// The installed pi loading one of ZeroLux's helpers instead of running a session. Only the
// account helper is played: one provider, signed out while this home says so, signed in
// again by the code this home keeps.
if (process.argv.includes("--list-models")) {
  if (!process.env.ZEROLUX_PI_ACCOUNT) process.exit(1);
  const { serve } = await import("../account.ts");
  await serve({
    listCredentials: async () => [{ providerId: "fixture", type: "oauth" }],
    getProvider: (id: string) =>
      id === "fixture"
        ? { id, name: "Fixture", auth: { oauth: {} } }
        : undefined,
    getAuth: async () => {
      if (existsSync(join(root, "signed-out")))
        throw new Error("OAuth refresh failed for fixture");
      return { auth: {} };
    },
    isUsingSubscription: () => true,
    login: async (
      _provider: string,
      _method: string,
      interaction: {
        notify: (event: object) => void;
        prompt: (prompt: object) => Promise<string>;
      },
    ) => {
      interaction.notify({
        type: "auth_url",
        url: "http://127.0.0.1/authorize",
      });
      const code = await interaction.prompt({
        type: "manual_code",
        message: "Paste the code",
      });
      if (code !== readFileSync(join(root, "sign-in-code"), "utf8").trim())
        throw new Error("Wrong code");
      unlinkSync(join(root, "signed-out"));
      return { type: "oauth" };
    },
  } as unknown as Parameters<typeof serve>[0]);
  process.exit(0);
}
const value = (name: string) => {
  const index = process.argv.indexOf(name);
  return index < 0 ? undefined : process.argv[index + 1];
};
const file = realpathSync(value("--session")!);
if (!file.startsWith(root + "/"))
  throw new Error("Fixture refuses a session outside its temporary HOME");
const manager = SessionManager.open(file);
const models = ["native-model", "native-alternate"].map((id) => ({
  provider: "fixture",
  id,
  name: `Fixture ${id}`,
  reasoning: true,
}));
const saved = manager.buildSessionContext();
const selected = value("--model") ?? saved.model?.modelId ?? "native-model";
const separator = selected.indexOf("/");
const provider =
  separator < 0
    ? (value("--provider") ?? saved.model?.provider ?? "fixture")
    : selected.slice(0, separator);
const modelId = separator < 0 ? selected : selected.slice(separator + 1);
let model = models.find(
  (model) => model.provider === provider && model.id === modelId,
)!;
if (!model) throw new Error("Unavailable fixture model");
let thinking = (value("--thinking") ??
  (saved.model ? saved.thinkingLevel : "high")) as ReturnType<
  ExtensionAPI["getThinkingLevel"]
>;
if (!manager.buildSessionContext().model) {
  manager.appendModelChange(model.provider, model.id);
  manager.appendThinkingLevelChange(thinking as "high");
}
appendFileSync(
  join(root, "native-starts.jsonl"),
  JSON.stringify({
    pid: process.pid,
    parent: process.ppid,
    native: manager.getSessionId(),
    file,
    explicit_model: Boolean(value("--model")),
    model: `${model.provider}/${model.id}`,
    effort: thinking,
  }) + "\n",
);
// `unwritten-record` in this home: as a session pi began on its own, whose file pi writes
// with its first answer. Until then nothing of the session is on disk where it will be.
const hidden = `${file}.unwritten`;
let unwritten = existsSync(join(root, "unwritten-record"));
const later: (() => void)[] = [];
if (unwritten) renameSync(file, hidden);
/** Records now, or with the first answer. */
const record = (write: () => void) => {
  if (unwritten) later.push(write);
  else write();
};
/** The first answer is about to be recorded: all of the session before it is written. */
function writeRecord() {
  if (!unwritten) return;
  unwritten = false;
  renameSync(hidden, file);
  for (const write of later.splice(0)) write();
}
const handlers = new Map<string, Array<(event: any, ctx: any) => any>>();
const tools = new Map<string, any>();
const commands = new Map<
  string,
  (args: string, ctx: ExtensionCommandContext) => Promise<void>
>();
const events = new EventEmitter();
let idle = true,
  closing = false;
type Given = string | { type: string; text?: string }[];
// A turn lasts as long as `slow-turn` in this home says, once: what is sent into it waits
// in pi's queue for its next step, and a stop ends it and leaves that queue as it was.
const waiting: Given[] = [];
let stop: (() => void) | undefined;
const usage = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};
/** What waited in the queue enters the context, as pi's steering does at a step. */
async function takeWaiting() {
  for (const content of waiting.splice(0)) {
    // As pi does: its extensions hear of the message before its record has it.
    await emit("message_start", { message: { role: "user", content } });
    await emit("message_end", { message: { role: "user", content } });
    record(() =>
      manager.appendMessage({
        role: "user",
        content,
        timestamp: Date.now(),
      } as Parameters<typeof manager.appendMessage>[0]),
    );
  }
}
/** The fixture's answer: every input in the context, then rest. */
async function answer() {
  writeRecord();
  const inputs = manager
    .getBranch()
    .flatMap((e) =>
      e.type === "message" && e.message.role === "user"
        ? [e.message.content]
        : [],
    );
  manager.appendMessage({
    role: "assistant",
    api: "anthropic-messages",
    provider: "fixture",
    model: model.id,
    stopReason: "stop",
    timestamp: Date.now(),
    content: [{ type: "text", text: JSON.stringify(inputs) }],
    usage,
  });
  idle = true;
  await emit("agent_settled", { aborted: false });
}
const ctx = {
  mode: value("--mode") === "rpc" ? "rpc" : "tui",
  cwd: process.cwd(),
  sessionManager: manager,
  get model() {
    return model;
  },
  modelRegistry: {
    getAvailable: () => models,
    hasConfiguredAuth: () => !existsSync(join(root, "no-auth")),
  },
  isIdle: () => idle,
  hasPendingMessages: () => waiting.length > 0,
  abort: () => {
    if (stop) stop();
    else idle = true;
  },
  shutdown: () => {
    void close();
  },
  ui: { setStatus() {}, notify() {}, getEditorText: () => "" },
} as unknown as ExtensionContext;
async function emit(name: string, event: unknown = {}) {
  for (const handler of handlers.get(name) ?? []) await handler(event, ctx);
}
const pi = {
  on(name: string, handler: (event: any, ctx: any) => any) {
    handlers.set(name, [...(handlers.get(name) ?? []), handler]);
  },
  registerTool(tool: any) {
    tools.set(tool.name, tool);
  },
  getActiveTools: () => [],
  setActiveTools() {},
  registerCommand(
    name: string,
    command: {
      handler: (args: string, ctx: ExtensionCommandContext) => Promise<void>;
    },
  ) {
    commands.set(name, command.handler);
  },
  appendEntry(type: string, data: unknown) {
    record(() => manager.appendCustomEntry(type, data));
  },
  getCommands: () => [],
  getThinkingLevel: () => thinking,
  setModel: async (next: typeof model) => {
    if (existsSync(join(root, "no-auth"))) return false;
    model = next;
    record(() => manager.appendModelChange(model.provider, model.id));
    await emit("model_select");
    return true;
  },
  setThinkingLevel: (next: typeof thinking) => {
    thinking = next;
    record(() => manager.appendThinkingLevelChange(next));
  },
  events: {
    on(name: string, handler: (...args: any[]) => void) {
      events.on(name, handler);
      return () => events.off(name, handler);
    },
    emit(name: string, data: unknown) {
      events.emit(name, data);
    },
  },
  // A note that asks for a turn starts one in a pi at rest, which takes its queue with it.
  sendMessage(
    message: { customType: string; content: string; display: boolean },
    options?: { triggerTurn?: boolean },
  ) {
    if (!options?.triggerTurn || !idle) return;
    idle = false;
    setTimeout(() => {
      void (async () => {
        await emit("agent_start");
        manager.appendCustomMessageEntry(
          message.customType,
          message.content,
          message.display,
        );
        await takeWaiting();
        await answer();
      })().catch((error) => {
        console.error(error);
        process.exit(7);
      });
    }, 10);
  },
  sendUserMessage(given: Given, options?: { expandPromptTemplates?: boolean }) {
    // Words alone, or words with images, as pi takes them: its record keeps them whole.
    const content =
      typeof given === "string"
        ? given
        : given
            .filter((part) => part.type === "text")
            .map((part) => part.text ?? "")
            .join("\n");
    if (
      options?.expandPromptTemplates &&
      content.startsWith("/zerolux-chat ")
    ) {
      const command = commands.get("zerolux-chat")!;
      void command(content.slice("/zerolux-chat ".length), {
        ...ctx,
        // As pi moves in its tree: before a message written to it, to have it written
        // again, and onto any other entry. It writes nothing, and tells its extensions.
        navigateTree: async (entry: string) => {
          const target = manager.getEntry(entry)!;
          const old = manager.getLeafId();
          const written =
            target.type === "custom_message" ||
            (target.type === "message" && target.message.role === "user");
          if (!written) manager.branch(entry);
          else if (target.parentId) manager.branch(target.parentId);
          else manager.resetLeaf();
          await emit("session_tree", {
            newLeafId: manager.getLeafId(),
            oldLeafId: old,
            fromExtension: true,
          });
          return { cancelled: false };
        },
      } as ExtensionCommandContext);
      return;
    }
    // Sent into a turn that lasts, it waits in pi's queue.
    if (stop) return void waiting.push(given);
    // `drop-input` in this home: pi drops this one, once, and tells no one.
    const dropped = join(root, "drop-input");
    if (existsSync(dropped)) return void unlinkSync(dropped);
    // `late-input`: pi takes this one only after that long, once, saying nothing meanwhile.
    const late = join(root, "late-input");
    const after = existsSync(late) ? Number(readFileSync(late, "utf8")) : 0;
    if (after) unlinkSync(late);
    else idle = false;
    setTimeout(() => {
      idle = false;
      void (async () => {
        const envelope = /^Chat: (\S+); delivery: (\S+)$/m.exec(content);
        if (!envelope) {
          await emit("agent_start");
          await emit("message_start", {
            message: { role: "user", content: given },
          });
          await emit("message_end", {
            message: { role: "user", content: given },
          });
          record(() =>
            manager.appendMessage({
              role: "user",
              content: given,
              timestamp: Date.now(),
            } as Parameters<typeof manager.appendMessage>[0]),
          );
          // Its provider no longer renews the sign-in: the turn ends as pi ends it, with
          // everything the provider answered.
          if (existsSync(join(root, "signed-out"))) {
            writeRecord();
            manager.appendMessage({
              role: "assistant",
              api: "anthropic-messages",
              provider: "fixture",
              model: model.id,
              stopReason: "error",
              errorMessage:
                'OAuth refresh failed for fixture: HTTP request failed. status=400; body={"error": "invalid_grant"}; stack=Error: HTTP request failed.\n    at postJson (fixture.js:1:1)',
              timestamp: Date.now(),
              content: [],
              usage: {
                input: 0,
                output: 0,
                cacheRead: 0,
                cacheWrite: 0,
                totalTokens: 0,
                cost: {
                  input: 0,
                  output: 0,
                  cacheRead: 0,
                  cacheWrite: 0,
                  total: 0,
                },
              },
            });
            idle = true;
            await emit("agent_settled");
            return;
          }
          const slow = join(root, "slow-turn");
          if (existsSync(slow)) {
            const lasts = Number(readFileSync(slow, "utf8"));
            unlinkSync(slow);
            const stopped = await new Promise<boolean>((resolve) => {
              const timer = setTimeout(() => resolve(false), lasts);
              stop = () => {
                clearTimeout(timer);
                resolve(true);
              };
            });
            stop = undefined;
            if (stopped) {
              // `abort-reads` in this home: as when a tool was running, pi takes what waits
              // into the turn it is ending, where no model reads it.
              if (existsSync(join(root, "abort-reads"))) await takeWaiting();
              writeRecord();
              manager.appendMessage({
                role: "assistant",
                api: "anthropic-messages",
                provider: "fixture",
                model: model.id,
                stopReason: "aborted",
                timestamp: Date.now(),
                content: [],
                usage,
              });
              idle = true;
              await emit("agent_settled", { aborted: true });
              return;
            }
            await takeWaiting();
          }
          await answer();
          return;
        }
        const [, chat, reply] = envelope;
        appendFileSync(
          join(root, "native-inputs.jsonl"),
          JSON.stringify({ reply }) + "\n",
        );
        await emit("agent_start");
        await emit("message_start", { message: { role: "user", content } });
        await emit("message_end", { message: { role: "user", content } });
        record(() =>
          manager.appendMessage({
            role: "user",
            content,
            timestamp: Date.now(),
          }),
        );
        await tools.get("zerolux_send").execute("fixture", {
          chat: chat!,
          reply_to: reply!,
          text: "Fixture pi response; no model",
        });
        idle = true;
        await emit("agent_settled");
      })().catch((error) => {
        console.error(error);
        process.exit(7);
      });
    }, after || 10);
  },
} as unknown as ExtensionAPI;
chatExtension(pi);
chatExtension(pi); // Explicit companion plus project installation must not duplicate controllers.
await emit("session_start", { reason: "startup" });
let buffer = "";
// How it delivers what waits and whether it compacts by itself, as its host last set them.
let steering = "one-at-a-time";
let compacts = true;
const settings = SettingsManager.create(process.cwd(), getAgentDir());
// The command of its person's own that runs.
let shell: Bun.Subprocess | undefined;
const cwd = process.cwd();
process.stdin.on("data", (bytes) => {
  buffer += bytes;
  let end: number;
  while ((end = buffer.indexOf("\n")) >= 0) {
    const request = JSON.parse(buffer.slice(0, end));
    buffer = buffer.slice(end + 1);
    const answer = (data?: Record<string, unknown>) =>
      request.id !== undefined &&
      console.log(
        JSON.stringify({
          type: "response",
          id: request.id,
          command: request.type,
          success: true,
          ...(data ? { data } : {}),
        }),
      );
    // How pi delivers what waits in its queues, and what it does by itself: each said to
    // its home, where a test reads it. No input of its own.
    if (
      [
        "set_steering_mode",
        "set_follow_up_mode",
        "set_auto_compaction",
        "set_auto_retry",
        "abort_bash",
      ].includes(request.type)
    ) {
      if (request.type === "abort_bash") shell?.kill();
      if (request.type === "set_steering_mode") steering = request.mode;
      if (request.type === "set_auto_compaction") compacts = request.enabled;
      appendFileSync(
        join(root, "native-rpc.jsonl"),
        JSON.stringify({ ...request, id: undefined }) + "\n",
      );
      if (request.type === "set_auto_retry") {
        settings.setRetryEnabled(request.enabled);
        void settings.flush().then(() => answer());
      } else answer();
      continue;
    }
    // Its person's own command, run for real in the session's folder as pi runs it: what it
    // prints is said as it comes, and its answer comes when it ends.
    if (request.type === "bash") {
      const ran = Bun.spawn(["/bin/sh", "-c", request.command], {
        cwd,
        stdout: "pipe",
        stderr: "pipe",
      });
      shell = ran;
      void (async () => {
        let output = "";
        const said = async (printed: ReadableStream<Uint8Array>) => {
          const text = new TextDecoder();
          for await (const bytes of printed) {
            const delta = text.decode(bytes, { stream: true });
            output += delta;
            console.log(
              JSON.stringify({
                type: "bash_execution_update",
                id: request.id,
                delta,
              }),
            );
          }
        };
        await Promise.all([said(ran.stdout), said(ran.stderr)]);
        const exitCode = await ran.exited;
        const cancelled = ran.signalCode !== null;
        if (shell === ran) shell = undefined;
        manager.appendMessage({
          role: "bashExecution",
          command: request.command,
          output,
          exitCode: cancelled ? undefined : exitCode,
          cancelled,
          truncated: false,
          timestamp: Date.now(),
        } as never);
        answer({ output, exitCode, cancelled, truncated: false });
      })();
      continue;
    }
    // Its page, written where it is asked, as pi's own export says where it wrote it.
    if (request.type === "export_html") {
      writeFileSync(
        request.outputPath,
        `<!doctype html><title>${manager.getSessionId()}</title>`,
      );
      answer({ path: request.outputPath });
      continue;
    }
    if (request.type === "get_session_stats") {
      // This scripted session records zero usage on every assistant message.
      answer({ tokens: { total: 0 }, cost: 0 });
      continue;
    }
    if (request.type !== "get_state")
      throw new Error("Fixture refuses native prompt commands");
    answer({
      sessionId: manager.getSessionId(),
      sessionFile: file,
      model,
      thinkingLevel: thinking,
      steeringMode: steering,
      autoCompactionEnabled: compacts,
    });
  }
});
async function close() {
  if (closing) return;
  closing = true;
  await emit("session_shutdown", { reason: "quit" });
  // A real pi with a long session, its extensions and its servers takes seconds to end:
  // this one takes as long as its home says, whatever asks it to.
  const slow = join(root, "slow-exit");
  if (existsSync(slow))
    await new Promise((resolve) =>
      setTimeout(resolve, Number(readFileSync(slow, "utf8"))),
    );
  process.exit(0);
}
process.stdin.on("end", () => {
  void close();
});
process.on("SIGTERM", () => {
  void close();
});
