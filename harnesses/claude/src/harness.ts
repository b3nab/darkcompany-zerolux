import {
  resolveSettings,
  type FastModeDisabledReason,
  type FastModeState,
  type ModelInfo,
<<<<<<< HEAD
=======
  type PermissionUpdate,
>>>>>>> origin/main
  type Query,
  type SDKMessage,
  type Settings,
} from "@anthropic-ai/claude-agent-sdk";
import {
  harnessChange,
  type HarnessChange,
  type HarnessChoices,
  type HarnessServer,
  type HarnessState,
  type HarnessWay,
} from "@zerolux/bridge";
import { appliedSettings } from "./settings.ts";

/** How long one of Claude Code's answers is waited for: what it does not say in time is left out. */
const PATIENCE_MS = 4000;

async function within<T>(ask: () => Promise<T>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      ask(),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), PATIENCE_MS);
      }),
    ]);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

type Speed = {
  fast_mode_state?: FastModeState;
  fast_mode_disabled_reason?: FastModeDisabledReason;
};

function speed({ fast_mode_state, fast_mode_disabled_reason }: Speed) {
  if (fast_mode_state || fast_mode_disabled_reason)
    return { fast_mode_state, fast_mode_disabled_reason };
}

/** Claude Code's settings for a folder, as it merges them itself, without starting it. */
export type ReadSettings = (folder: string) => Promise<Settings>;
export const installedSettings: ReadSettings = async (cwd) =>
  (await resolveSettings({ cwd })).effective;

export interface HarnessHost {
  query(): Query | undefined;
  folder(): string;
  settings: ReadSettings;
  /** The installed Claude Code's version, for a session that has not said it yet. */
  version(): Promise<string>;
  /** What the turn waits on goes on beside it. */
  aside(): Promise<void>;
  /** The commands of its person's own that run now, in no turn. */
  own(): { id: string; name: string; own: true }[];
  /** Ends one of them; whether it was one. */
  stopOwn(id: string): boolean;
  /** It holds something else now, by itself: ZeroLux is told. */
  changed(): void;
}

const SERVER_STATUS: Record<string, HarnessServer["status"]> = {
  connected: "connected",
  failed: "failed",
  "needs-auth": "needs-auth",
  pending: "starting",
  disabled: "off",
};

/** A hook's own line, whatever runs it: its command, prompt, address or tool. */
function hookLine(hook: Record<string, unknown>) {
  for (const key of ["command", "prompt", "url"])
    if (typeof hook[key] === "string") return hook[key] as string;
  return typeof hook.server === "string" && typeof hook.tool === "string"
    ? `${hook.server} ${hook.tool}`
    : "";
}

/**
 * What a Claude Code session holds besides its words, read from Claude Code itself each
 * time, and the changes it takes while it runs. Only what its public interface gives.
 */
export class ClaudeHarness {
  /** What the person chose: applied again to each Claude Code this session starts. */
  private readonly choices: Required<HarnessChoices>;
  /** The folders the running Claude Code was started with. */
  private launched: string[] = [];
  /** As Claude Code last said them at the start of a turn. */
  private said: {
    version?: string;
    style?: string;
    model?: string;
    fast?: Speed;
    servers?: string;
    skills?: string[];
  } = {};
  /** What was asked of this Claude Code and it took: thinking has no reading of its own. */
  private thinking?: boolean;
  private suggestion: string | null = null;
  /** Some failures are explained only by the attempt, not by mcpServerStatus. */
  private reconnectErrors = new Map<string, string>();
  private tasks: { id: string; name: string }[] = [];
<<<<<<< HEAD
=======
  /** Whether any work goes on beside its turns, its subagents' too. */
  private wide = false;
  /** What its person allowed for as long as the session lasts. */
  private readonly allowed: PermissionUpdate[];
>>>>>>> origin/main
  /** Claude Code refused to let its work go on beside: its session has that turned off. */
  private asideOff = false;
  private reading?: Promise<HarnessState>;

  constructor(
    private readonly host: HarnessHost,
    choices: HarnessChoices = {},
<<<<<<< HEAD
=======
    rules: PermissionUpdate[] = [],
>>>>>>> origin/main
  ) {
    this.choices = {
      ways: { ...choices.ways },
      servers: { ...choices.servers },
      skills: { ...choices.skills },
      folders: [...(choices.folders ?? [])],
    };
<<<<<<< HEAD
=======
    this.allowed = [...rules];
>>>>>>> origin/main
  }

  /** What Claude Code is started with, for what it only takes then. */
  launch() {
    this.launched = [...this.choices.folders];
    this.thinking = undefined;
    this.reconnectErrors.clear();
    this.said = {};
    this.reading = undefined;
    this.tasks = [];
<<<<<<< HEAD
=======
    this.wide = false;
>>>>>>> origin/main
    this.suggestion = null;
    return {
      promptSuggestions: true,
      ...(this.launched.length ? { additionalDirectories: this.launched } : {}),
    };
  }

  /**
   * The person's choices that a Claude Code does not keep from one start to the next, given
   * to the one just started. One it no longer takes is left as it is there.
   */
  async restore() {
    const again: HarnessChange[] = [
      ...Object.entries(this.choices.ways).map(([way, value]) => ({
        way,
        value,
      })),
      ...Object.keys(this.choices.servers).map((server) => ({
        server,
        to: "off" as const,
      })),
    ];
    for (const change of again) await this.apply(change).catch(() => {});
<<<<<<< HEAD
=======
    const permissions = this.permissions();
    if (permissions)
      await this.host
        .query()
        ?.applyFlagSettings({ permissions })
        .catch(() => {});
  }

  get beside() {
    return this.wide;
  }

  get rules(): readonly PermissionUpdate[] {
    return this.allowed;
  }

  allow(rules: PermissionUpdate[]) {
    const kept = new Set(this.allowed.map((rule) => JSON.stringify(rule)));
    this.allowed.push(...rules.filter((r) => !kept.has(JSON.stringify(r))));
  }

  /** What was allowed for the session, as Claude Code's settings write it. */
  private permissions(): Settings["permissions"] | undefined {
    const allow = this.allowed.flatMap((rule) =>
      rule.type === "addRules" && rule.behavior === "allow"
        ? rule.rules.map(({ toolName, ruleContent }) =>
            ruleContent ? `${toolName}(${ruleContent})` : toolName,
          )
        : [],
    );
    const additionalDirectories = this.allowed.flatMap((rule) =>
      rule.type === "addDirectories" ? rule.directories : [],
    );
    if (!allow.length && !additionalDirectories.length) return;
    return {
      ...(allow.length ? { allow } : {}),
      ...(additionalDirectories.length ? { additionalDirectories } : {}),
    };
>>>>>>> origin/main
  }

  observe(message: SDKMessage) {
    if (message.type === "result") {
      const fast = speed(message);
      if (fast) {
        const before = this.said.fast;
        this.said.fast = fast;
        if (JSON.stringify(fast) !== JSON.stringify(before)) this.refresh();
      }
      return;
    }
    if (message.type === "prompt_suggestion") {
      this.suggestion = message.suggestion;
      return this.host.changed();
    }
    if (message.type !== "system") return;
    if (message.subtype === "init") {
      const before = JSON.stringify(this.said);
      const first = this.said.servers === undefined;
      this.said = {
        version: message.claude_code_version ?? this.said.version,
        style: message.output_style ?? this.said.style,
        model: message.model,
        fast: speed(message) ?? this.said.fast,
        servers: JSON.stringify(
          (message.mcp_servers ?? []).map(({ name, status }) => [name, status]),
        ),
        skills: message.skills ?? this.said.skills,
      };
      if (
        (!first || this.said.fast || this.said.model) &&
        before !== JSON.stringify(this.said)
      )
        this.refresh();
    } else if (message.subtype === "session_state_changed") {
      // What it thought came next was for the turn before this one.
      if (message.state !== "idle") this.suggestion = null;
    } else if (message.subtype === "background_tasks_changed") {
      // Its subagents have their own place; what only keeps itself up to date is not work.
<<<<<<< HEAD
=======
      this.wide = message.tasks.some((task) => !task.ambient);
>>>>>>> origin/main
      this.tasks = message.tasks
        .filter((task) => !task.ambient && task.task_type !== "local_agent")
        .map((task) => ({ id: task.task_id, name: task.description }));
      this.host.changed();
    } else if (message.subtype === "commands_changed") this.host.changed();
  }

  refresh() {
    this.reading = undefined;
    this.host.changed();
  }

  /** The model is already known before a first turn, and can change between turns. */
  private async controls(
    query: Query,
    summary?: Promise<{ model: string } | undefined>,
  ) {
    const [started, applied, models] = await Promise.all([
      within(() => query.initializationResult()),
      within(() => appliedSettings(query)),
      within(() => query.supportedModels()),
    ]);
    const catalog = models ?? started?.models;
    let name =
      typeof applied?.model === "string" ? applied.model : this.said.model;
    if (!name && catalog?.length)
      name = (
        await (summary ??
          within(() => query.getContextUsage({ detail: "summary" })))
      )?.model;
    // Recent Claude Code releases report supportsThinkingOff ahead of the SDK types.
    const model: (ModelInfo & { supportsThinkingOff?: boolean }) | undefined =
      name
        ? catalog?.find(
            (item) => item.value === name || item.resolvedModel === name,
          )
        : undefined;
    const { fast_mode_state: state, fast_mode_disabled_reason: reason } =
      this.said.fast ?? started ?? {};
    const fast =
      model?.supportsFastMode &&
      state &&
      (!reason || reason === "sdk_opt_in_required" || reason === "pending")
        ? state === "on"
        : undefined;
    return { started, fast, thinking: model?.supportsThinkingOff !== false };
  }

  /** As it is now: one reading for all who ask at once. */
  state(): Promise<HarnessState> {
    if (!this.reading) {
      const reading = this.read().finally(() => {
        if (this.reading === reading) this.reading = undefined;
      });
      this.reading = reading;
    }
    return this.reading;
  }

  private async read(): Promise<HarnessState> {
    const query = this.host.query();
    if (!query) throw new Error("The session is not running");
    // Its own estimates: counting each part exactly asks its provider every time.
    const summary = within(() => query.getContextUsage({ detail: "summary" }));
    const [usage, servers, agents, commands, controls, settings, version] =
      await Promise.all([
        summary,
        within(() => query.mcpServerStatus()),
        within(() => query.supportedAgents()),
        within(() => query.supportedCommands()),
        this.controls(query, summary),
        within(() => this.host.settings(this.host.folder())),
        this.said.version ?? within(() => this.host.version()),
      ]);
    const { started, fast, thinking } = controls;
    const style = this.said.style ?? started?.output_style;
    const about = new Map(
      (commands ?? []).map((command) => [command.name, command.description]),
    );
    const skills =
      usage?.skills?.skillFrontmatter.map((skill) => skill.name) ??
      this.said.skills ??
      [];
    const ways: HarnessWay[] = [];
    if (fast !== undefined)
      ways.push({
        key: "fast",
        label: "Fast",
        about: "Same model, answers sooner, costs more",
        value: fast,
        near: true,
      });
    if (thinking)
      ways.push({
        key: "thinking",
        label: "Thinking",
        about: "Reasons before it answers",
        value: this.thinking ?? settings?.alwaysThinkingEnabled !== false,
        near: true,
      });
    const styles = started?.available_output_styles ?? [];
    if (styles.length && style !== undefined)
      ways.push({
        key: "style",
        label: "Answers",
        about: "Its output style",
        value: style,
        // Its styles name themselves; its usual one is written as the others are.
        options: Object.fromEntries(
          styles.map((style) => [
            style,
            style === "default" ? "Default" : style,
          ]),
        ),
      });
    if (typeof usage?.isAutoCompactEnabled === "boolean")
      ways.push({
        key: "auto_compact",
        label: "Compact when full",
        about: "Summarizes older work by itself",
        value: usage.isAutoCompactEnabled,
      });
    const later = this.choices.folders
      .filter((folder) => !this.launched.includes(folder))
      .map((folder) => ({ folder }));
    return {
      version: version ?? "",
      context: (usage?.categories ?? []).flatMap(({ name, tokens, kind }) =>
        // What waits outside its window fills nothing.
        kind === "deferred"
          ? []
          : [{ name, tokens, kind: kind === "buffer" ? "kept" : kind }],
      ),
      servers: (servers ?? [])
        // ZeroLux's own tools, which this runner serves, are not the person's to turn off.
        .filter(
          (server) =>
            server.source !== "sdk" &&
            (server.source !== undefined || server.name !== "zerolux"),
        )
        .map((server) => {
          if (server.status !== "failed" || server.error)
            this.reconnectErrors.delete(server.name);
          const error = server.error || this.reconnectErrors.get(server.name);
          return {
            name: server.name,
            status: SERVER_STATUS[server.status] ?? "failed",
            tools: server.tools?.length ?? 0,
            ...(error ? { error } : {}),
            can: ["switch", "again"],
          };
        }),
      skills: skills.map((name) => ({
        name,
        about: about.get(name) ?? "",
        on: true,
        fixed: true,
      })),
      agents: (agents ?? []).map(({ name, description }) => ({
        name,
        about: description,
      })),
      memory: (usage?.memoryFiles ?? []).map(({ path, tokens }) => ({
        path,
        tokens,
      })),
      hooks: settings?.disableAllHooks
        ? []
        : Object.entries(settings?.hooks ?? {}).flatMap(([event, matchers]) =>
            matchers.flatMap(({ matcher, hooks }) =>
              hooks.map((hook) => ({
                when: matcher ? `${event} ${matcher}` : event,
                command: hookLine(hook),
              })),
            ),
          ),
      ways,
      next: this.suggestion,
      folders: [...this.launched],
      aside: !this.asideOff,
      beside: [...this.tasks, ...this.host.own()],
      // Its runner runs its person's own commands in its folder.
      shell: true,
      ...(later.length ? { later } : {}),
    };
  }

  /** One change, taken by Claude Code as it runs, then what it holds after it. */
  async change(input: unknown): Promise<HarnessState> {
    const change = harnessChange(input);
    if ("server" in change) this.reconnectErrors.delete(change.server);
    try {
      await this.apply(change);
    } catch (error) {
      // Reconnecting can reject precisely because the server failed again.
      if ("server" in change && change.to === "again") {
        this.reading = undefined;
        const state = await this.state();
        const failed = state.servers.find(
          (s) => s.name === change.server && s.status === "failed",
        );
        if (failed) {
          if (!failed.error && error instanceof Error) {
            failed.error = error.message;
            this.reconnectErrors.set(change.server, error.message);
          }
          return state;
        }
      }
      throw error;
    }
    if ("way" in change) this.choices.ways[change.way] = change.value;
    else if ("server" in change && change.to === "off")
      this.choices.servers[change.server] = false;
    else if ("server" in change && change.to === "on")
      delete this.choices.servers[change.server];
    // Read after it: a reading asked for before the change does not say it.
    this.reading = undefined;
    return this.state();
  }

  private async apply(change: HarnessChange) {
    const query = this.host.query();
    if (!query) throw new Error("The session is not running");
    const refused = new Error("Claude Code does not offer this");
    if ("way" in change) {
      const { way, value } = change;
      if (way === "fast" && typeof value === "boolean") {
        if ((await this.controls(query)).fast === undefined) throw refused;
        const before = this.said.fast;
        await query.applyFlagSettings({ fastMode: value });
        // The startup snapshot predates this flag. Newer turn reports take precedence.
        if (this.said.fast === before)
          this.said.fast = { fast_mode_state: value ? "on" : "off" };
      } else if (way === "thinking" && typeof value === "boolean") {
        if (!(await this.controls(query)).thinking) throw refused;
        // No limit of ours: on, it thinks as much as its model does by itself.
        await query.setMaxThinkingTokens(value ? null : 0);
        this.thinking = value;
      } else if (way === "auto_compact" && typeof value === "boolean")
        await query.applyFlagSettings({ autoCompactEnabled: value });
      else if (way === "style" && typeof value === "string") {
        const { available_output_styles: styles = [] } =
          await query.initializationResult();
        if (!styles.includes(value)) throw refused;
        await query.applyFlagSettings({ outputStyle: value });
        this.said.style = value;
      } else throw refused;
    } else if ("server" in change) {
      if (change.to === "again") await query.reconnectMcpServer(change.server);
      else if (change.to === "sign-in") throw refused;
      else await query.toggleMcpServer(change.server, change.to === "on");
    } else if ("folder" in change) {
      // Claude Code takes its folders as it starts: kept, it has this one from its next start.
      if (!this.choices.folders.includes(change.folder))
        this.choices.folders.push(change.folder);
    } else if ("aside" in change) {
      try {
        await this.host.aside();
      } catch (error) {
        this.asideOff = true;
        throw error;
      }
    } else if ("stop" in change) {
      if (!this.host.stopOwn(change.stop)) await query.stopTask(change.stop);
    } else throw refused;
  }
}
