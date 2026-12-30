import { mkdir, realpath } from "node:fs/promises";
import { realpathSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, isAbsolute, join } from "node:path";
import {
  forkSession,
  getSessionInfo,
  query,
  type PermissionMode,
  type PermissionUpdate,
  type Options,
  type EffortLevel,
} from "@anthropic-ai/claude-agent-sdk";
import {
  AgentLinkChild,
  chatRequest,
  LocalControl,
  Transport,
  kernelURL,
  settingsPatch,
  harnessChoices,
  integrationCode,
  type HarnessChoices,
  type IntegrationCode,
  type NativeAgentSettings,
  type NativeSettingsPatch,
  type ChatRequest,
  type Inbox,
} from "@zerolux/bridge";
import { ClaudeAgent, type StartQuery } from "./agent.ts";
import { ClaudeExecution, spawnClaude } from "./execution.ts";
import type { ReadSettings } from "./harness.ts";
import { modelOptions, PERMISSION_MODES } from "./settings.ts";
import { wakes } from "./wakes.ts";

export interface Subscriber {
  start(executable: string, base: string, token: string): Promise<void>;
  stop(): Promise<void>;
}
export interface RunnerDeps {
  start: StartQuery;
  subscriber(
    invalidate: () => void,
    lost: (restarting: boolean) => void,
  ): Subscriber;
  connect(base: string, token: string): ChatRequest;
  /** Whether Claude Code already has a transcript for this session in this folder. */
  saved(nativeSessionId: string, workspace: string): Promise<boolean>;
  /** Whether the session ever set itself something that wakes it. */
  wakes(nativeSessionId: string): Promise<boolean>;
  /** The same SDK child, guarded by this host's existing exclusive lease. */
  execution?: ClaudeExecution;
  code?: IntegrationCode;
  /** The native executable this runner started, and the currently installed one. */
  native?: IntegrationCode;
  /** The kernel finds this runner under the native session it now serves. */
  republish?: () => Promise<void>;
  /** Claude Code's settings for a folder, and its version: the installed one's. */
  settings?: ReadSettings;
  version?: () => Promise<string>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export interface RunnerConfig {
  nativeSessionId: string;
  workspace: string;
  mode: PermissionMode;
  /** Managed SDK child; resume uses Claude's saved session and native configuration. */
  managed?: boolean;
  /** Native prompt preset for new sessions or resumed terminal conversations. */
  systemPrompt?: "claude_code";
  /** Session-only native launch flags; validated before any chat input is dispatched. */
  initial?: NativeSettingsPatch;
  /** What its person chose for what it holds, as ZeroLux kept it. */
  harness?: HarnessChoices;
<<<<<<< HEAD
=======
  /** What they allowed for as long as the session lasts, in one of its runners before. */
  rules?: PermissionUpdate[];
>>>>>>> origin/main
  /** Where all a long command of its person's printed is kept. */
  kept?: string;
}

/**
 * Runs one Claude Code session for as long as the session lives. The kernel binds it to a
 * chat link, rebinds it after a restart (`prepare`, `bind`), and ends it with `stop`.
 */
export class Runner {
  readonly agent: ClaudeAgent;
  private readonly transport: Transport;
  private subscriber?: Subscriber;
  private stopping?: Promise<void>;
  /**
   * The ZeroLux session the first bind named: every later bind must name it again. Its ID is
   * the link's, so the kernel can prepare or stop it even after a lost answer.
   */
  private identity?: { id: string; actor_id: string | null };
  /** The kernel and token in use: the same bind again changes nothing. */
  private credentials?: string;
  /** Control operations run one at a time, in the order they arrive. */
  private ops: Promise<unknown> = Promise.resolve();
  private started = false;
  private startupFailed = false;
  private updateTarget?: string;
  private updateNativeTarget?: string;
  private updateEntry?: string;
  /** The process is let go because its session is still, not for newer code. */
  private resting = false;
  private updatePrepared?: NativeAgentSettings;
  private readonly initial: NativeSettingsPatch;
  private stopped = false;
  private stopRequested = false;
  private pendingBinds = 0;
  private readonly pendingStops = new Set<string>();
  private bridgeStopping?: Promise<void>;
  private nativeRun?: Promise<void>;
  private nativeClosing?: Promise<void>;
  private ended!: () => void;
  /** Settles when the session ends: by Stop, or because Claude Code exited. */
  readonly finished = new Promise<void>((resolve) => (this.ended = resolve));

  constructor(
    private readonly config: RunnerConfig,
    private readonly deps: RunnerDeps,
  ) {
    this.initial = settingsPatch(config.initial ?? {}, ["model", "effort"]);
    this.transport = new Transport(() => {
      this.agent.setDispatchEnabled(false);
      void this.stopSubscriber();
    });
    this.agent = new ClaudeAgent(
      { nativeSessionId: config.nativeSessionId, workspace: config.workspace },
      this.transport.request,
      {
        choices: config.harness,
<<<<<<< HEAD
=======
        rules: config.rules,
>>>>>>> origin/main
        settings: deps.settings,
        version: deps.version,
        kept: config.kept,
      },
    );
    this.agent.setDispatchEnabled(false);
  }

  describe() {
    return {
      kind: "claude-runner",
      native_session_id: this.config.nativeSessionId,
      workspace: this.config.workspace,
      permission_mode: this.config.mode,
      capabilities: [
        "subscriber-path-v1",
        "agent-settings-v1",
        "interrupt-v1",
        "input-v1",
        "input-v2",
        "commands-v1",
        "usage-v1",
        "images-v1",
        "rewind-files-v1",
        "edit-input-v1",
        "harness-v1",
        "shell-v1",
        ...(this.config.managed && this.deps.code && this.deps.execution
          ? ["integration-update-v1", "integration-target-v1", "rest-v1"]
          : []),
      ],
      integration_revision: this.deps.code?.revision,
      native_revision: this.deps.native?.revision,
      settings: this.agent.settings.values(),
      title: `Claude Code — ${basename(this.config.workspace)}`,
      busy: this.agent.busy,
      // Native startup stays issued across prepare/revocation, including legacy hosts.
      started: this.started,
      bound: this.transport.bound,
      ...(this.deps.execution
        ? { native_guard: 1, ...this.deps.execution.describe() }
        : {}),
    };
  }

  /** One control operation from the kernel, already authenticated; one at a time, in order. */
  handle(method: string, request: Record<string, unknown>) {
    // A valid Stop must be visible before a blocked bind reaches query/spawn. Cleanup
    // remains serialized, but its intent does not wait behind file/network operations.
    if (method === "bind") this.pendingBinds++;
    if (
      this.config.managed &&
      method === "stop" &&
      typeof request.link_id === "string" &&
      request.link_id.length > 0 &&
      request.link_id.length <= 200
    ) {
      if (this.identity ? this.mine(request) : this.pendingBinds === 0)
        this.requestStop();
      else if (!this.identity) this.pendingStops.add(request.link_id);
    }
    const op = this.ops
      .catch(() => {})
      .then(() => this.run(method, request))
      .finally(() => {
        if (method === "bind") this.pendingBinds--;
      });
    this.ops = op;
    return op;
  }

  private requestStop() {
    this.stopRequested = true;
    this.agent.setDispatchEnabled(false);
    this.deps.execution?.requestStop();
    // Stop closes delivery admission immediately, not after the pending bind ACK.
    this.bridgeStopping ??= this.agent.bridge.stop().catch(() => {});
    this.transport.close();
    if (this.deps.execution) void this.closeNative().catch(() => {});
  }

  private mine(request: Record<string, unknown>) {
    return this.identity
      ? request.link_id === this.identity.id
      : typeof request.link_id === "string" && request.link_id !== "";
  }

  private async run(method: string, request: Record<string, unknown>) {
    // Before a bind names the session, any link ID may only Stop it (a start that failed).
    const mine =
      this.mine(request) && (this.identity !== undefined || method === "stop");
    // A Stop whose answer was lost may come again; nothing else does after it.
    if (this.stopped) {
      if (method === "stop" && mine) return {};
      throw new Error("The session has stopped");
    }
    if (method === "bind") return this.bind(request);
    if (!mine) throw new Error("Unknown link");
    if (method === "settings") {
      if (this.stopRequested || !this.transport.bound)
        throw new Error("The session is not connected");
      if (this.updateTarget && request.values !== undefined)
        throw new Error(
          "The integration is updating; refresh before changing settings",
        );
      const refresh = request.check !== true;
      const before = this.agent.settings.values().model;
      if (refresh) this.agent.invalidateUsage();
      try {
        return {
          settings:
            request.values === undefined
              ? await this.agent.settings.read()
              : await this.agent.settings.apply(
                  request.values,
                  request.check === true,
                ),
        };
      } finally {
        if (refresh && this.agent.settings.values().model !== before)
          this.agent.harness.refresh();
        if (refresh) await this.agent.reportUsage();
      }
    }
    if (method === "input") {
      if (this.stopRequested || !this.transport.bound)
        throw new Error("The session is not connected");
      const mode = request.mode ?? "steer";
      const images = (request.images ?? []) as {
        path: string;
        media_type: string;
      }[];
      if (
        typeof request.text !== "string" ||
        (!request.text.trim() && !images.length) ||
        (mode !== "steer" && mode !== "queue" && mode !== "interrupt") ||
        !Array.isArray(images) ||
        images.some(
          (image) =>
            typeof image?.path !== "string" ||
            typeof image.media_type !== "string",
        ) ||
        (request.ids !== undefined &&
          (!Array.isArray(request.ids) ||
            request.ids.some((id) => typeof id !== "string" || !id)))
      )
        throw new Error("Invalid input request");
      // Under ZeroLux's ids: whether it is held in this runner until the session takes it.
      const ids = (request.ids ?? []) as string[];
      const held = await this.agent.say(request.text, mode, images, ids);
      return ids.length ? { held } : {};
    }
    if (method === "edit_input") {
      if (this.stopRequested || !this.transport.bound)
        throw new Error("The session is not connected");
      if (typeof request.text !== "string" || !request.text.trim())
        throw new Error("Write something to send");
      if (typeof request.before === "string" && request.before) {
        await this.agent.editInput(request.before, request.text);
        return {};
      }
      // The first input: nothing comes before it to go back to. Claude starts again from
      // nothing, as the new native session the kernel named.
      const next = request.replacement;
      if (
        request.before != null ||
        typeof next !== "string" ||
        !UUID.test(next) ||
        next === this.config.nativeSessionId
      )
        throw new Error("Claude did not record a parent for this input");
      await this.agent.editInput(null, request.text, next);
      this.config.nativeSessionId = next;
      await this.deps.republish?.();
      return { native_session_id: next };
    }
    if (method === "rewind_files") {
      if (this.stopRequested || !this.transport.bound)
        throw new Error("The session is not connected");
      if (typeof request.message_id !== "string" || !request.message_id)
        throw new Error("Invalid rewind request");
      return {
        result: await this.agent.rewindFiles(
          request.message_id,
          request.dry_run === true,
        ),
      };
    }
    if (method === "commands") {
      if (this.stopRequested || !this.transport.bound)
        throw new Error("The session is not connected");
      return { commands: await this.agent.commands() };
    }
    if (method === "usage") {
      if (this.stopRequested || !this.transport.bound)
        throw new Error("The session is not connected");
      return await this.agent.usage();
    }
    if (method === "shell") {
      if (this.stopRequested || !this.transport.bound)
        throw new Error("The session is not connected");
      if (typeof request.command !== "string" || !request.command.trim())
        throw new Error("Write a command to run");
      // Started: what it prints and how it ends are in the session's record.
      this.agent.runOwn(request.command);
      return {};
    }
    if (method === "harness" || method === "harness_change") {
      if (this.stopRequested || !this.transport.bound)
        throw new Error("The session is not connected");
      return {
        harness:
          method === "harness"
            ? await this.agent.harness.state()
            : await this.agent.harness.change(request.change),
      };
    }
    if (method === "interrupt") {
      if (this.stopRequested || !this.transport.bound)
        throw new Error("The session is not connected");
      return { interrupted: await this.agent.interrupt() };
    }
    if (method === "update") return this.prepareUpdate(request);
    if (method === "update_commit") return this.commitUpdate(request);
    if (method === "update_cancel") {
      this.cancelUpdate();
      return {};
    }
    if (method === "prepare") return this.prepare();
    if (method === "stop") return this.stop();
    throw new Error("Unknown control operation");
  }

  private cancelUpdate() {
    this.resting = false;
    this.updateTarget = undefined;
    this.updateNativeTarget = undefined;
    this.updateEntry = undefined;
    this.updatePrepared = undefined;
    if (!this.stopRequested) this.agent.bridge.resumeInput();
  }

  /**
   * Whether this process may end now, for its session to go on later under another one: for
   * newer code, or because it has been still for a while (`rest`). Then what the process
   * alone holds, as work beside the turns or a wake-up it set itself, keeps it.
   */
  private async prepareUpdate(request: Record<string, unknown>) {
    if (request.rest === true) return this.prepareRest();
    const code = this.deps.code;
    const revision = request.revision;
    const nativeRevision = request.native_revision;
    const entry = request.entry;
    if (
      !this.config.managed ||
      !this.deps.execution ||
      !code ||
      typeof revision !== "string" ||
      !/^[a-f0-9]{64}$/.test(revision) ||
      (entry !== undefined &&
        (typeof entry !== "string" || !isAbsolute(entry))) ||
      (nativeRevision !== undefined &&
        (typeof nativeRevision !== "string" || !nativeRevision))
    )
      throw new Error("Unsupported integration update");
    if (this.stopRequested || !this.transport.bound)
      throw new Error("The session is not connected");
    try {
      const nativeChanged =
        nativeRevision !== undefined &&
        nativeRevision !== this.deps.native?.revision;
      if (
        (!nativeChanged && revision === code.revision) ||
        code.current(entry as string | undefined) !== revision ||
        (nativeRevision !== undefined &&
          this.deps.native?.current() !== nativeRevision)
      ) {
        this.cancelUpdate();
        return { pending: false };
      }
      // Do not close a new session before Claude has persisted its native identity.
      if (
        !this.started ||
        !(await this.deps.saved(
          this.config.nativeSessionId,
          this.config.workspace,
        ))
      )
        return { pending: true };
      this.updateTarget = revision;
      this.updateNativeTarget = nativeRevision as string | undefined;
      this.updateEntry = entry as string | undefined;
      this.updatePrepared = undefined;
      if (!(await this.agent.prepareUpdate())) return { pending: true };
      const { values } = await this.agent.settings.read();
      if (
        !values.model ||
        !values.permission_mode ||
        !PERMISSION_MODES.includes(values.permission_mode as PermissionMode)
      )
        throw new Error("Native settings are not confirmed");
      if (
        this.stopRequested ||
        !this.agent.updateReady ||
        code.current(this.updateEntry) !== revision ||
        (nativeRevision !== undefined &&
          this.deps.native?.current() !== nativeRevision)
      )
        throw new Error("The integration update checkpoint changed");
      this.updatePrepared = { ...values };
      return { pending: true, ready: true, settings: values };
    } catch (error) {
      this.cancelUpdate();
      throw error;
    }
  }

  private async prepareRest() {
    if (!this.config.managed || !this.deps.execution)
      throw new Error("Unsupported integration update");
    if (this.stopRequested || !this.transport.bound)
      throw new Error("The session is not connected");
    // An update asked for first goes first.
    if (this.updateTarget) return { ready: false };
    try {
      const kept = async () => {
        if (!this.started) return "its start";
        if (this.agent.awake) return this.agent.awake;
        const { nativeSessionId, workspace } = this.config;
        if (!(await this.deps.saved(nativeSessionId, workspace)))
          return "no transcript yet";
        await this.agent.knowWakes(() => this.deps.wakes(nativeSessionId));
        return this.agent.awake;
      };
      const by = await kept();
      if (by) return { ready: false, by };
      this.resting = true;
      if (!(await this.agent.prepareUpdate()) || !this.agent.restReady) {
        this.cancelUpdate();
        return { ready: false, by: this.agent.awake ?? "its chats" };
      }
      const { values } = await this.agent.settings.read();
      if (
        !values.model ||
        !PERMISSION_MODES.includes(values.permission_mode as PermissionMode)
      )
        throw new Error("Native settings are not confirmed");
      if (this.stopRequested || !this.agent.restReady)
        throw new Error("The session is not still any more");
      this.updatePrepared = { ...values };
      return {
        ready: true,
        settings: values,
        rules: this.agent.harness.rules,
      };
    } catch (error) {
      this.cancelUpdate();
      throw error;
    }
  }

  /** Whether what was prepared still holds: the same code to go to, or still at rest. */
  private get updateHolds() {
    return this.resting
      ? this.agent.restReady
      : this.agent.updateReady &&
          this.deps.code?.current(this.updateEntry) === this.updateTarget &&
          (this.updateNativeTarget === undefined ||
            this.deps.native?.current() === this.updateNativeTarget);
  }

  private async commitUpdate(request: Record<string, unknown>) {
    const checkpoint = this.updatePrepared;
    if (
      this.stopRequested ||
      !this.transport.bound ||
      !checkpoint ||
      this.resting !== (request.rest === true) ||
      request.revision !== this.updateTarget ||
      request.native_revision !== this.updateNativeTarget ||
      request.entry !== this.updateEntry ||
      !this.agent.updateReady
    )
      throw new Error("The integration update is not ready");
    try {
      // Close only while the effective settings still match what the kernel saved.
      const { values } = await this.agent.settings.read();
      if (
        this.stopRequested ||
        !this.transport.bound ||
        !this.updateHolds ||
        values.model !== checkpoint.model ||
        values.effort !== checkpoint.effort ||
        values.permission_mode !== checkpoint.permission_mode
      )
        throw new Error("The integration update checkpoint changed");
    } catch (error) {
      this.cancelUpdate();
      throw error;
    }
    this.updatePrepared = undefined;
    // The kernel persisted the native checkpoint first. No Owner Stop or new input:
    // normal recovery resumes the same identity only after verified native exit.
    this.agent.bridge.handOff();
    this.transport.close();
    await this.closeNative();
    await this.stopSubscriber();
    this.ended();
    return { updating: true };
  }

  private async bind(request: Record<string, unknown>) {
    if (this.startupFailed)
      throw new Error(
        "Native startup settings were not confirmed; Stop before resuming this session",
      );
    if (this.stopRequested)
      throw new Error("The session was stopped before binding");
    const { base_url, token, executable } = request;
    if ([base_url, token, executable].some((v) => typeof v !== "string" || !v))
      throw new Error("Incomplete bind request");
    const origin = kernelURL(base_url as string);
    const credentials = JSON.stringify([origin, token]);
    // The same bind again (its answer was lost) changes nothing.
    if (
      this.identity &&
      this.transport.bound &&
      credentials === this.credentials
    )
      return { link_id: this.identity.id };
    if (this.identity && !this.transport.rebindable)
      throw new Error("Prepare the link before binding it again");
    const next = this.deps.connect(origin, token as string);
    const { session } = await next<Inbox>("/chat/inbox");
    // Not its folder: Claude Code moves a session between folders, and ZeroLux follows it.
    if (
      session.harness !== "claude-code" ||
      session.native_session_id !== this.config.nativeSessionId ||
      session.status === "stopped" ||
      (this.identity &&
        (session.id !== this.identity.id ||
          session.actor_id !== this.identity.actor_id))
    )
      throw new Error("The token does not name this session");
    this.identity ??= { id: session.id, actor_id: session.actor_id };
    if (this.pendingStops.has(this.identity.id)) this.requestStop();
    this.pendingStops.clear();
    if (this.stopRequested)
      throw new Error("The session was stopped before binding");
    const subscriber = this.deps.subscriber(
      () => {
        if (!this.stopRequested) void this.agent.refresh();
      },
      (restarting) => void this.agent.bridge.subscriberStopped(restarting),
    );
    this.transport.bind(next);
    try {
      await this.stopping; // The old subscriber, stopped on a revocation, has ended.
      await subscriber.start(executable as string, origin, token as string);
      if (!this.started) {
        const resume = await this.deps.saved(
          this.config.nativeSessionId,
          this.config.workspace,
        );
        if (request.resume === true && !resume)
          throw new Error(
            "The saved Claude session is missing; no replacement session was started",
          );
        const options: Options = {
          permissionMode: this.config.mode,
          // Make the native mode selectable, not active. In a privileged process don't
          // request the startup capability implicitly; Claude decides on an explicit launch.
          allowDangerouslySkipPermissions:
            this.config.mode === "bypassPermissions" ||
            (this.config.managed === true && process.getuid?.() !== 0),
          extraArgs: { chrome: null },
          env: {
            // The list of its steps, which today's models are given only where it is asked
            // for: ZeroLux shows how far a session is by it.
            CLAUDE_CODE_ENABLE_TODO_TOOLS: "1",
            ...process.env,
            CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: "1",
          },
          ...(this.initial.model ? { model: this.initial.model } : {}),
          ...(this.initial.effort
            ? { effort: this.initial.effort as EffortLevel }
            : {}),
          ...(this.config.managed && this.config.systemPrompt
            ? {
                systemPrompt: {
                  type: "preset",
                  preset: this.config.systemPrompt,
                },
              }
            : {}),
        };
        await this.agent.bridge.connect();
        if (this.stopRequested)
          throw new Error("The session was stopped before native execution");
        this.started = true;
        const execution = this.deps.execution;
        this.nativeRun = this.agent
          .run(
            this.deps.start,
            {
              ...options,
              ...(execution
                ? {
                    spawnClaudeCodeProcess: (spawn) => execution.spawn(spawn),
                  }
                : {}),
            },
            resume,
            this.identity.actor_id !== null,
          )
          .catch((error: unknown) =>
            console.error(
              error instanceof Error
                ? error.message
                : "Claude Code session failed",
            ),
          )
          .finally(this.ended);
        const startup = {
          ...this.initial,
          ...(this.config.mode === "bypassPermissions" ||
          this.config.mode === "dontAsk"
            ? { permission_mode: this.config.mode }
            : {}),
        };
        if (Object.keys(startup).length) {
          try {
            await this.agent.settings.verifyStart(startup);
          } catch (error) {
            this.startupFailed = true;
            throw error;
          }
        }
        // What its person chose before, for the Claude Code just started.
        await this.agent.harness.restore();
      } else this.agent.bridge.forgetShown(); // A rebind follows a kernel restart.
      if (this.stopRequested)
        throw new Error("The session was stopped while binding");
      await this.agent.bridge.ready();
      if (this.stopRequested)
        throw new Error("The session was stopped while binding");
    } catch (error) {
      // Half bound: nothing more with this token, and the same bind may be tried again.
      await subscriber.stop().catch(() => {});
      await this.transport.pause();
      throw error;
    }
    this.subscriber = subscriber;
    this.credentials = credentials;
    this.agent.setDispatchEnabled(true);
    // Rebinding after a kernel restart invalidates its earlier update preparation.
    // Reopen admission only now that the new token and native startup are confirmed.
    if (this.updateTarget || this.resting) this.cancelUpdate();
    void this.agent.reportUsage();
    // What it holds of the owner's inputs, said as it links: none, from a new runner.
    this.agent.reportOpenWork();
    void this.agent.refresh();
    return { link_id: this.identity.id };
  }

  /** The kernel is about to rotate the token: nothing goes out with the old one after this. */
  private async prepare() {
    this.agent.setDispatchEnabled(false);
    this.updatePrepared = undefined;
    await this.stopSubscriber();
    await this.transport.pause();
    return {};
  }

  /** The owner's Stop: only a turn a chat message started is interrupted, then the session ends. */
  private async stop() {
    this.stopped = true;
    // A paused or revoked link has nobody to tell: fail at once rather than wait for a bind.
    if (!this.transport.bound) this.transport.close();
    await (this.bridgeStopping ?? this.agent.bridge.stop());
    this.transport.close();
    if (this.deps.execution) await this.closeNative();
    else this.agent.close();
    await this.stopSubscriber();
    // The control answers this Stop before the process ends.
    this.ended();
    return {};
  }

  /** Close the SDK query and wait for its native child to exit. */
  closeNative(): Promise<void> {
    this.stopRequested = true;
    this.deps.execution?.requestStop();
    return (this.nativeClosing ??= (async () => {
      this.agent.close();
      await Promise.all([this.nativeRun, this.deps.execution?.waitForExit()]);
    })());
  }

  /** Stops the subscriber; a new one starts only once the old one has ended. */
  private stopSubscriber() {
    const subscriber = this.subscriber;
    this.subscriber = undefined;
    const stopping = (this.stopping ?? Promise.resolve()).then(() =>
      subscriber?.stop(),
    );
    this.stopping = stopping.catch(() => {});
    return stopping;
  }
}

/**
 * Starts a runner from its environment, as the kernel launches it, and resolves with its exit
 * code once the session ends. `ready` sees the runner before the kernel can bind it.
 */
const installedCode = integrationCode(import.meta.url);

export async function launch(
  deps: RunnerDeps,
  ready?: (runner: Runner) => void,
): Promise<number> {
  const env = process.env;
  const registry = env.ZEROLUX_RUNNER_REGISTRY;
  const nativeSessionId = env.ZEROLUX_NATIVE_SESSION;
  const mode = env.ZEROLUX_PERMISSION_MODE as PermissionMode;
  if (!registry || !nativeSessionId || !env.ZEROLUX_WORKSPACE || !mode)
    throw new Error(
      "ZEROLUX_RUNNER_REGISTRY, ZEROLUX_NATIVE_SESSION, ZEROLUX_WORKSPACE and ZEROLUX_PERMISSION_MODE are required",
    );
  if (!PERMISSION_MODES.includes(mode))
    throw new Error(`Unknown permission mode ${mode}`);
  const workspace = await realpath(env.ZEROLUX_WORKSPACE);
  const managed = env.ZEROLUX_CLAUDE_MANAGED === "1";
  const systemPrompt = managed ? env.ZEROLUX_SYSTEM_PROMPT : undefined;
  if (systemPrompt !== undefined && systemPrompt !== "claude_code")
    throw new Error(`Unknown system prompt ${systemPrompt}`);
  const chosen = JSON.parse(env.ZEROLUX_HARNESS ?? "{}") as {
    rules?: PermissionUpdate[];
  };
  const runnerDeps: RunnerDeps = { code: installedCode, ...deps };
  const runner = new Runner(
    {
      nativeSessionId,
      workspace,
      mode,
      // Beside its runners' own files, which this computer keeps.
      kept: join(registry, "own-commands"),
      ...(managed
        ? {
            managed,
            initial: settingsPatch(
              JSON.parse(env.ZEROLUX_INITIAL_SETTINGS ?? "{}"),
              ["model", "effort"],
            ),
<<<<<<< HEAD
            harness: harnessChoices(JSON.parse(env.ZEROLUX_HARNESS ?? "{}")),
=======
            harness: harnessChoices(chosen),
            rules: Array.isArray(chosen.rules) ? chosen.rules : [],
>>>>>>> origin/main
          }
        : {}),
      ...(systemPrompt ? { systemPrompt: "claude_code" } : {}),
    },
    runnerDeps,
  );
  const control = new LocalControl(
    registry,
    {
      describe: () => runner.describe(),
      handle: (method, request) => runner.handle(method, request),
    },
    "claude",
  );
  await mkdir(registry, { recursive: true, mode: 0o700 });
  // SIGTERM (the machine shutting down) ends the process cleanly; Stop is the kernel's `stop`.
  const terminated = new Promise<void>((resolve) =>
    process.once("SIGTERM", () => resolve()),
  );
  const execution = managed ? new ClaudeExecution() : undefined;
  runnerDeps.execution = execution;
  runnerDeps.republish = () => control.republish();
  try {
    ready?.(runner);
    await control.start();
    await Promise.race([runner.finished, terminated]);
  } finally {
    try {
      if (execution) await runner.closeNative();
    } finally {
      await control.close();
    }
  }
  return 0;
}

/**
 * The Claude Code this host runs: the installed executable the embedder named; else the
 * native CLI the SDK packages for this platform, resolved as the SDK itself does (musl
 * first on a musl Linux); else, with no SDK package installed, the `claude` on PATH. One
 * executable path for this host. None: nothing to run or restore with.
 */
export function resolveClaudeExecutable(
  named = process.env.ZEROLUX_CLAUDE_EXECUTABLE,
  platform = process.platform,
  arch = process.arch,
  musl = isMusl(),
  onPath: (name: string) => string | null = (name) => Bun.which(name),
): string {
  if (named) return named;
  const base = "@anthropic-ai/claude-agent-sdk";
  const suffix = platform === "win32" ? ".exe" : "";
  const candidates =
    platform === "linux"
      ? musl
        ? [`${base}-linux-${arch}-musl`, `${base}-linux-${arch}`]
        : [`${base}-linux-${arch}`, `${base}-linux-${arch}-musl`]
      : [`${base}-${platform}-${arch}`];
  const require = createRequire(import.meta.url);
  for (const candidate of candidates)
    try {
      return require.resolve(`${candidate}/claude${suffix}`);
    } catch {
      /* The next candidate, or none. */
    }
  const installed = onPath(`claude${suffix}`);
  if (installed) return installed;
  throw new Error(
    `No Claude Code for ${platform}-${arch}: install Claude Code (on PATH, or named with ZEROLUX_CLAUDE_EXECUTABLE), or the SDK's native package`,
  );
}

/** The installed file's identity, shared with the kernel without executing Claude. */
export function nativeCode(
  executable: string,
): (IntegrationCode & { executable: string }) | undefined {
  const current = () => {
    const path = realpathSync(executable);
    const file = statSync(path, { bigint: true });
    if (!file.isFile() || file.size === 0n)
      throw new Error("The installed Claude executable is incomplete");
    return JSON.stringify([
      path,
      file.size.toString(),
      (file.mtimeNs / 1_000_000n).toString(),
    ]);
  };
  try {
    const revision = current();
    return { revision, current, executable: JSON.parse(revision)[0] as string };
  } catch {
    return undefined;
  }
}

/** Initialize the installed harness for its catalog, without a prompt or saved session. */
export const catalog = (
  start: StartQuery,
  workspace: string,
  executable: string,
  timeoutMs = 20_000,
) =>
  asked(
    start,
    workspace,
    executable,
    async (native) => modelOptions(await native.supportedModels()),
    "Claude's model catalog timed out",
    timeoutMs,
  );

/**
 * The account's plan as the installed Claude Code reads it now, without a session: who it
 * is and the plan's usage windows. The shape a running session answers `usage` with.
 */
export const usage = (
  start: StartQuery,
  workspace: string,
  executable: string,
  // What used it is found in every transcript of this computer's last week.
  drivers = false,
  timeoutMs = drivers ? 140_000 : 20_000,
) =>
  asked(
    start,
    workspace,
    executable,
    async (native) => {
      const [account, usage] = await Promise.all([
        native.accountInfo(),
        native.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({
          skipBehaviors: !drivers,
        }),
      ]);
      return { account, usage, rate_limit: null };
    },
    "Claude's plan usage timed out",
    timeoutMs,
  );

/** What the installed harness answers once initialized: no prompt, no saved session. */
async function asked<T>(
  start: StartQuery,
  workspace: string,
  executable: string,
  read: (native: ReturnType<StartQuery>) => Promise<T>,
  late: string,
  timeoutMs: number,
) {
  const abortController = new AbortController();
  let finish!: () => void;
  const stopped = new Promise<void>((resolve) => (finish = resolve));
  const prompt = {
    async *[Symbol.asyncIterator]() {
      await stopped;
    },
  };
  const native = start({
    prompt,
    options: {
      cwd: workspace,
      pathToClaudeCodeExecutable: executable,
      abortController,
      persistSession: false,
      tools: [],
      mcpServers: {},
      strictMcpConfig: true,
      settings: { disableAllHooks: true },
      spawnClaudeCodeProcess: spawnClaude,
    },
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      read(native),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          abortController.abort();
          reject(new Error(late));
        }, timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
    finish();
    native.close();
    await native.return(undefined);
  }
}

function isMusl(): boolean {
  if (process.platform !== "linux") return false;
  const report = (
    process as unknown as {
      report?: {
        getReport?: () => { header?: { glibcVersionRuntime?: string } };
      };
    }
  ).report?.getReport?.();
  return !report?.header?.glibcVersionRuntime;
}

/**
 * A copy of a saved session to go on from on its own: all of it, or up to one of its
 * messages. Claude Code's own fork, in the session's folder; prints the new session's ID.
 */
export async function fork(session: string, folder: string, upTo?: string) {
  const { sessionId } = await forkSession(session, {
    dir: folder,
    ...(upTo ? { upToMessageId: upTo } : {}),
  });
  return sessionId;
}

if (import.meta.main && process.argv[2] === "catalog") {
  catalog(query, process.cwd(), resolveClaudeExecutable()).then(
    (models) => console.log(JSON.stringify(models)),
    (error: unknown) => {
      console.error(error instanceof Error ? error.message : "Catalog failed");
      process.exitCode = 1;
    },
  );
} else if (import.meta.main && process.argv[2] === "usage") {
  usage(
    query,
    process.cwd(),
    resolveClaudeExecutable(),
    process.argv[3] === "drivers",
  ).then(
    (read) => console.log(JSON.stringify(read)),
    (error: unknown) => {
      console.error(error instanceof Error ? error.message : "Usage failed");
      process.exitCode = 1;
    },
  );
} else if (import.meta.main && process.argv[2] === "fork") {
  const [session, upTo] = process.argv.slice(3);
  fork(session!, process.cwd(), upTo || undefined).then(
    (id) => console.log(JSON.stringify({ session_id: id })),
    (error: unknown) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exit(1);
    },
  );
} else if (import.meta.main) {
  const managed = process.env.ZEROLUX_CLAUDE_MANAGED === "1";
  // Resolve the installed executable once for this managed host.
  const native = managed ? nativeCode(resolveClaudeExecutable()) : undefined;
  let pinned: string | undefined = native?.executable;
  const executable = () => (pinned ??= resolveClaudeExecutable());
  launch({
    native,
    // As `claude --version` prints it: the version, then its name.
    version: async () => {
      const asked = Bun.spawn([executable(), "--version"], {
        stdin: "ignore",
        stderr: "ignore",
        windowsHide: true,
      });
      return (await new Response(asked.stdout).text()).trim().split(/\s/)[0]!;
    },
    start: (parameters) =>
      query({
        ...parameters,
        options: {
          spawnClaudeCodeProcess: spawnClaude,
          ...parameters.options,
          ...(managed
            ? { pathToClaudeCodeExecutable: executable() }
            : process.env.ZEROLUX_CLAUDE_EXECUTABLE
              ? {
                  pathToClaudeCodeExecutable:
                    process.env.ZEROLUX_CLAUDE_EXECUTABLE,
                }
              : {}),
        },
      }),
    subscriber: (invalidate, lost) => new AgentLinkChild(invalidate, lost),
    connect: chatRequest,
    saved: async (id, dir) => Boolean(await getSessionInfo(id, { dir })),
    wakes,
  }).then(
    (code) => process.exit(code),
    (error: unknown) => {
      console.error(error instanceof Error ? error.message : "Runner failed");
      process.exit(1);
    },
  );
}
