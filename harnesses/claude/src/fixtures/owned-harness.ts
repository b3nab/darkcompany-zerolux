import { createHash, randomUUID } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import type {
  Options,
  Query,
  SDKMessage,
  SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import {
  AgentLinkChild,
  chatRequest,
  checkModelChoice,
  integrationCode,
  settingsPatch,
} from "@zerolux/bridge";
import { launch, nativeCode, type Runner } from "../runner.ts";

/**
 * The real runner with a scripted model instead of Claude, for the kernel's end-to-end tests.
 * Same environment as the runner. An owner message: a turn that asks for `fixture_operation`
 * and, once allowed, answers it in its chat. Another agent's message: a turn that reads it. Every step goes
 * to `<workspace>/runner-trace.jsonl`, with IDs only, never message text.
 */
const workspace = process.env.ZEROLUX_WORKSPACE ?? ".";
const tracePath = join(workspace, "runner-trace.jsonl");
// The isolated terminal fixture's native transcript, not a ZeroLux sidecar.
const terminalHistory = (id: string) =>
  join(process.env.HOME!, ".claude/projects/terminal-fixture", `${id}.jsonl`);
const trace = (event: string, fields: Record<string, unknown> = {}) =>
  appendFileSync(
    tracePath,
    `${JSON.stringify({ event, pid: process.pid, at: Date.now(), ...fields })}\n`,
  );
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
const models = [
  {
    value: "native-default",
    displayName: "Native default",
    supportsFastMode: true,
    supportedEffortLevels: ["low", "high"],
  },
  {
    value: "native-alternate",
    displayName: "Native alternate",
    supportedEffortLevels: ["medium", "high"],
  },
];

let runner!: Runner;

function scripted(
  prompt: AsyncIterable<SDKUserMessage>,
  options: Options,
): Query {
  const sessionId = options.resume ?? options.sessionId ?? "";
  let model = options.model ?? "native-default";
  const nativeModels = models.map((entry) => ({
    ...entry,
    resolvedModel:
      existsSync(join(workspace, "catalog-alias")) &&
      entry.value === "native-default"
        ? "native-previous"
        : undefined,
  }));
  model =
    nativeModels.find((entry) => entry.value === model)?.resolvedModel ?? model;
  let effort = options.effort ?? "high";
  let permissionMode = options.permissionMode ?? "default";
  // What it holds besides its words, as Claude Code would say it.
  let fast = false;
  let compacts = true;
  let style = "default";
  const servers = [
    { name: "zerolux", status: "connected", source: "sdk", tools: [] },
    {
      name: "linear",
      status: "connected",
      source: "user",
      tools: [{ name: "issues" }, { name: "create" }],
    },
    { name: "sentry", status: "needs-auth", source: "project" },
  ];
  // The model remains scripted in this fixture. A real, isolated child exercises the
  // SDK spawn contract, with no Claude binary, credentials or model requests.
  const native = options.spawnClaudeCodeProcess?.({
    command: process.execPath,
    args: [
      "-e",
      existsSync(join(workspace, "keep-native"))
        ? 'process.stdin.resume(); setInterval(() => {}, 1000); await Bun.write("native-ready", String(process.pid))'
        : "process.stdin.resume()",
    ],
    cwd: workspace,
    env: {
      HOME: process.env.HOME,
      TMPDIR: process.env.TMPDIR,
      PATH: process.env.PATH,
    },
    signal: new AbortController().signal,
  });
  native?.stdout.resume();
  const out: SDKMessage[] = [];
  let wake: (() => void) | undefined;
  let closed = false;
  // Model the SDK's stream ending when its native child dies.
  native?.on("exit", () => {
    closed = true;
    wake?.();
  });
  let abort = new AbortController();
  const emit = (message: unknown) => {
    out.push(message as SDKMessage);
    wake?.();
  };
  const state = (to: "running" | "idle") =>
    emit({
      type: "system",
      subtype: "session_state_changed",
      state: to,
      uuid: randomUUID(),
      session_id: sessionId,
    });
  trace("start", {
    native_pid:
      native && "pid" in native && typeof native.pid === "number"
        ? native.pid
        : null,
    resume: Boolean(options.resume),
    mode: options.permissionMode,
    session: sessionId,
    model: options.model ?? null,
    effort: options.effort ?? null,
    system_prompt: options.systemPrompt ?? null,
<<<<<<< HEAD
    hooks: Boolean(options.hooks),
=======
    hooks: Object.keys(options.hooks ?? {}),
>>>>>>> origin/main
    folders: options.additionalDirectories ?? null,
    history:
      options.resume && existsSync(terminalHistory(sessionId))
        ? createHash("sha256")
            .update(readFileSync(terminalHistory(sessionId)))
            .digest("hex")
        : null,
  });

  emit({
    type: "system",
    subtype: "init",
    model,
    effort,
    permissionMode,
    session_id: sessionId,
    uuid: randomUUID(),
  });
  void (async () => {
    for await (const input of prompt) {
      if (closed) return;
      const uuid = String(input.uuid);
      const text = String(input.message.content);
      // Written into its record for it to read later: it starts no turn.
      if (input.shouldQuery === false) {
        trace("append", { uuid, own: text.startsWith("<zerolux-command>") });
        continue;
      }
      // Another agent's message: its envelope marks the author a peer.
      const owner = !text.includes('" (peer)');
      // Whose words the runner says they are, as Claude Code takes it: `human` for a
      // person's own.
      trace("input", {
        kind: owner ? "owner" : "peer",
        uuid,
        origin: input.origin?.kind ?? null,
      });
      const command = /^\/(model|effort) (\S+)$/.exec(text);
      if (command) {
        trace("command", { command: command[1], value: command[2], uuid });
        while (existsSync(join(workspace, "hold-command")) && !closed)
          await settle();
        if (command[1] === "model") model = command[2]!;
        else effort = command[2]! as typeof effort;
        emit({
          type: "result",
          subtype: "success",
          uuid: randomUUID(),
          session_id: sessionId,
          user_message_uuid: uuid,
          user_message_uuids: [uuid],
          local_command: command[1],
        });
        continue;
      }
      state("running");
      emit({
        type: "assistant",
        uuid: randomUUID(),
        session_id: sessionId,
        parent_tool_use_id: null,
        message: { role: "assistant", content: [] },
        user_message_uuid: uuid,
        user_message_uuids: [uuid],
      });
      await settle(); // The runner reads the echo before the tool call.
      if (owner) {
        const result = await options.canUseTool!(
          "fixture_operation",
          { operation: "fixture" },
          {
            signal: abort.signal,
            toolUseID: randomUUID(),
            requestId: randomUUID(),
          },
        );
        trace("permission", { behavior: result?.behavior });
        const [, chat, replyTo] =
          /^Chat: (\S+); delivery: (\S+)$/m.exec(text) ?? [];
        if (result?.behavior === "allow" && chat) {
          const { outcome } = await runner.agent.bridge.post(
            chat,
            "Fixture operation done.",
            replyTo,
          );
          trace("reply", { chat, reply_to: replyTo, outcome });
        }
      } else trace("peer", { batches: text.split("[ZeroLux]").length - 1 });
      emit({
        type: "result",
        subtype: "success",
        uuid: randomUUID(),
        session_id: sessionId,
        user_message_uuid: uuid,
        user_message_uuids: [uuid],
      });
      state("idle");
      // What it thinks comes next, after the turn, where it was asked to say it.
      if (options.promptSuggestions)
        emit({
          type: "prompt_suggestion",
          suggestion: "Go on",
          uuid: randomUUID(),
          session_id: sessionId,
        });
    }
  })();

  async function* stream() {
    for (;;) {
      const next = out.shift();
      if (next) yield next;
      else if (closed) return;
      else await new Promise<void>((resolve) => (wake = resolve));
    }
  }
  return Object.assign(stream(), {
    initializationResult: async () => ({
      current_permission_mode: permissionMode,
      output_style: style,
      available_output_styles: ["default", "Explanatory"],
      fast_mode_state: fast ? "on" : "off",
    }),
    mcpServerStatus: async () => {
      // As they were when asked, however late the answer leaves.
      const said = structuredClone(servers);
      const hold = join(workspace, "hold-harness");
      if (existsSync(hold)) trace("holding");
      while (existsSync(hold) && !closed) await settle();
      return said;
    },
    supportedAgents: async () => [
      { name: "Explore", description: "Looks through the code" },
    ],
    toggleMcpServer: async (name: string, enabled: boolean) => {
      const server = servers.find((one) => one.name === name);
      if (!server) throw new Error("No such server");
      server.status = enabled ? "connected" : "disabled";
      trace("harness", { server: name, enabled });
    },
    reconnectMcpServer: async (name: string) => {
      trace("harness", { server: name, again: true });
    },
    setMaxThinkingTokens: async (tokens: number | null) => {
      trace("harness", { thinking: tokens !== 0 });
    },
    backgroundTasks: async () => {
      trace("harness", { aside: true });
      return true;
    },
    stopTask: async (task: string) => {
      trace("harness", { stop: task });
    },
    accountInfo: async () => ({
      email: "fixture@example.com",
      subscriptionType: "max",
      apiProvider: "firstParty",
    }),
    usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET: async () => ({
      subscription_type: "max",
      rate_limits_available: true,
      rate_limits: {
        five_hour: { utilization: 31, resets_at: "2026-10-23T14:00:00Z" },
        seven_day: { utilization: 12, resets_at: null },
      },
      behaviors: null,
    }),
    getSettings: async () => ({
      applied: { model, effort },
      effective: { env: { PRIVATE_FIXTURE_VALUE: "must-not-be-published" } },
    }),
    getContextUsage: async () => ({
      model,
      categories: [
        { name: "Messages", tokens: 40_000, kind: "used" },
        { name: "Memory files", tokens: 2_000, kind: "used" },
        { name: "Free space", tokens: 158_000, kind: "free" },
      ],
      memoryFiles: [
        { path: join(workspace, "CLAUDE.md"), type: "Project", tokens: 2_000 },
      ],
      skills: { skillFrontmatter: [{ name: "model", source: "builtin" }] },
      isAutoCompactEnabled: compacts,
      totalTokens: 42_000,
      maxTokens: existsSync(join(workspace, "context-window"))
        ? Number(readFileSync(join(workspace, "context-window"), "utf8"))
        : model === "native-alternate"
          ? 1_000_000
          : 200_000,
    }),
    supportedModels: async () => nativeModels,
    supportedCommands: async () =>
      existsSync(join(workspace, "no-setting-commands"))
        ? []
        : ["model", "effort"].map((name) => ({
            name,
            description: "",
            argumentHint: "<value>",
          })),
    setModel: async (value: string) => {
      model = value;
      trace("settings", { model, effort });
    },
    applyFlagSettings: async (settings: {
      model?: string;
      effortLevel?: Options["effort"];
      fastMode?: boolean;
      outputStyle?: string;
      autoCompactEnabled?: boolean;
    }) => {
      if (settings.model) model = settings.model;
      if (settings.effortLevel) effort = settings.effortLevel;
      if (settings.fastMode !== undefined) fast = settings.fastMode;
      if (settings.outputStyle !== undefined) style = settings.outputStyle;
      if (settings.autoCompactEnabled !== undefined)
        compacts = settings.autoCompactEnabled;
      if (settings.model || settings.effortLevel)
        trace("settings", { model, effort });
      else trace("harness", { fast, compacts, style });
    },
    setPermissionMode: async (mode: NonNullable<Options["permissionMode"]>) => {
      if (
        mode === "bypassPermissions" &&
        !options.allowDangerouslySkipPermissions
      )
        throw new Error("Native bypass capability was not enabled");
      permissionMode = mode;
      trace("settings", { permissionMode });
      emit({
        type: "system",
        subtype: "status",
        permissionMode,
        session_id: sessionId,
        uuid: randomUUID(),
      });
    },
    interrupt: async () => {
      trace("interrupt");
      abort.abort();
      abort = new AbortController();
      return undefined;
    },
    close: () => {
      trace("close");
      closed = true;
      native?.stdin.end();
      wake?.();
    },
  }) as unknown as Query;
}

// Claude Code's own fork of a saved session, as the runner's `fork` answers: a new ID.
if (process.argv[2] === "catalog") {
  console.log(
    JSON.stringify(
      models.map((model) => ({
        value: model.value,
        label: model.displayName,
        ...(existsSync(join(process.cwd(), "catalog-alias")) &&
        model.value === "native-default"
          ? { resolved_model: "native-current" }
          : {}),
        efforts: model.supportedEffortLevels,
      })),
    ),
  );
  process.exit(0);
}

// The installed harness asked for the plan without a session: what `usage` answers, with
// the week and the plan's name this fixture's home says, and each reading counted there.
if (process.argv[2] === "usage") {
  const home = process.env.HOME!;
  const said = (name: string) =>
    existsSync(join(home, name))
      ? readFileSync(join(home, name), "utf8").trim()
      : undefined;
  appendFileSync(join(home, "usage-reads"), "1\n");
  console.log(
    JSON.stringify({
      account: {
        email: "fixture@example.com",
        subscriptionType: said("plan-name") ?? "max",
        apiProvider: "firstParty",
      },
      usage: {
        subscription_type: "max",
        rate_limits_available: true,
        rate_limits: {
          seven_day: {
            utilization: Number(said("plan-week") ?? 12),
            resets_at: null,
          },
        },
        // Its transcripts are gone through only when asked.
        behaviors:
          process.argv[3] === "drivers"
            ? {
                day: {
                  behaviors: [],
                  agents: [],
                  skills: [],
                  plugins: [],
                  mcp_servers: [],
                },
                week: {
                  behaviors: [{ key: "long_context", pct: 61, count: 9 }],
                  agents: [{ name: "Explore", pct: 12 }],
                  skills: [{ name: "review", pct: 20 }],
                  plugins: [],
                  mcp_servers: [{ name: "linear", pct: 3 }],
                },
              }
            : null,
      },
      rate_limit: null,
    }),
  );
  process.exit(0);
}

if (process.argv[2] === "fork") {
  trace("fork", { session: process.argv[3], up_to: process.argv[4] ?? null });
  console.log(JSON.stringify({ session_id: randomUUID() }));
  process.exit(0);
}

launch(
  {
    code: integrationCode(import.meta.url),
    native: process.env.ZEROLUX_CLAUDE_EXECUTABLE
      ? nativeCode(process.env.ZEROLUX_CLAUDE_EXECUTABLE)
      : undefined,
    start: ({ prompt, options }) => scripted(prompt, options),
    subscriber: (invalidate, lost) => new AgentLinkChild(invalidate, lost),
    wakes: async () => existsSync(join(workspace, "wakes")),
    connect: (base, token) => {
      const failure = join(workspace, "bind-failure");
      if (existsSync(failure)) throw new Error(readFileSync(failure, "utf8"));
      return chatRequest(base, token);
    },
    // Both sessions created by this fixture and its independently started terminal, found as
    // the SDK finds them: in the folder Claude Code moved the session to last, else where it
    // began (its `getSessionInfo` reads `relocatedCwd`, else the first `cwd`).
    saved: async (id, dir) => {
      if (existsSync(tracePath)) return true;
      if (!existsSync(terminalHistory(id))) return false;
      const records = readFileSync(terminalHistory(id), "utf8")
        .split("\n")
        .filter((line) => line.trim())
        .map((line) => JSON.parse(line));
      const first = records[0];
      const moved = [...records]
        .reverse()
        .find((record) => record.type === "relocated")?.relocatedCwd;
      return first.sessionId === id && (moved ?? first.cwd) === dir;
    },
  },
  (created) => {
    runner = created;
    const handle = created.handle.bind(created);
    created.handle = async (method, request) => {
      if (method.startsWith("update")) trace("update_control", { method });
      if (
        method === "settings" &&
        request.values &&
        (existsSync(join(workspace, "legacy-update")) ||
          existsSync(join(workspace, "legacy-settings")))
      )
        checkModelChoice(
          await created.agent.settings.read(),
          settingsPatch(request.values, ["model", "effort", "permission_mode"]),
        );
      const result = await handle(method, request);
      const lost = join(workspace, "lose-next-bind-reply");
      if (method === "bind" && existsSync(lost)) {
        unlinkSync(lost);
        trace("lost_bind_ack");
        throw new Error("Fixture dropped the completed bind acknowledgement");
      }
      const lostInput = join(workspace, "lose-next-input-reply");
      if (method === "input" && existsSync(lostInput)) {
        unlinkSync(lostInput);
        trace("lost_input_ack");
        throw new Error("Fixture dropped the input acknowledgement");
      }
      return result;
    };
    const describe = created.describe.bind(created);
    created.describe = () => {
      const state = describe();
      if (existsSync(join(workspace, "legacy-update")))
        state.capabilities = state.capabilities.filter(
          (capability) => capability !== "integration-target-v1",
        );
      // A runner from before it could say what its harness holds, or run its person's
      // own commands.
      for (const [flag, control] of [
        ["legacy-harness", "harness-v1"],
        ["legacy-shell", "shell-v1"],
      ] as const)
        if (existsSync(join(workspace, flag)))
          state.capabilities = state.capabilities.filter(
            (capability) => capability !== control,
          );
      if (existsSync(join(workspace, "legacy-description")))
        for (const key of [
          "started",
          "native_guard",
          "native_phase",
          "native_pid",
        ])
          Reflect.deleteProperty(state, key);
      return state;
    };
  },
).then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : "Fixture failed");
    process.exit(1);
  },
);
