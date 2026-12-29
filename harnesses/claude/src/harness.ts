import {
  resolveSettings,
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

/** How long one of Claude Code's answers is waited for: what it does not say in time is left out. */
const PATIENCE_MS = 4000;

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
    fast?: boolean;
    servers?: string;
    skills?: string[];
  } = {};
  /** What was asked of this Claude Code and it took: thinking has no reading of its own. */
  private thinking?: boolean;
  private suggestion: string | null = null;
  private tasks: { id: string; name: string }[] = [];
  /** Claude Code refused to let its work go on beside: its session has that turned off. */
  private asideOff = false;
  private reading?: Promise<HarnessState>;

  constructor(
    private readonly host: HarnessHost,
    choices: HarnessChoices = {},
  ) {
    this.choices = {
      ways: { ...choices.ways },
      servers: { ...choices.servers },
      skills: { ...choices.skills },
      folders: [...(choices.folders ?? [])],
    };
  }

  /** What Claude Code is started with, for what it only takes then. */
  launch() {
    this.launched = [...this.choices.folders];
    this.thinking = undefined;
    this.said = {};
    this.tasks = [];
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
      ...Object.entries(this.choices.ways)
        // Its output style is in its own settings files: it reads it itself.
        .filter(([way]) => way !== "style")
        .map(([way, value]) => ({ way, value })),
      ...Object.keys(this.choices.servers).map((server) => ({
        server,
        to: "off" as const,
      })),
    ];
    for (const change of again) await this.apply(change).catch(() => {});
  }

  observe(message: SDKMessage) {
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
        fast:
          message.fast_mode_state === undefined
            ? this.said.fast
            : message.fast_mode_state !== "off",
        servers: JSON.stringify(
          (message.mcp_servers ?? []).map(({ name, status }) => [name, status]),
        ),
        skills: message.skills ?? this.said.skills,
      };
      if (!first && before !== JSON.stringify(this.said)) this.host.changed();
    } else if (message.subtype === "session_state_changed") {
      // What it thought came next was for the turn before this one.
      if (message.state !== "idle") this.suggestion = null;
    } else if (message.subtype === "background_tasks_changed") {
      // Its subagents have their own place; what only keeps itself up to date is not work.
      this.tasks = message.tasks
        .filter((task) => !task.ambient && task.task_type !== "local_agent")
        .map((task) => ({ id: task.task_id, name: task.description }));
      this.host.changed();
    } else if (message.subtype === "commands_changed") this.host.changed();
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
    const within = async <T>(ask: () => Promise<T>) => {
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
    };
    const [usage, servers, agents, commands, started, settings, version] =
      await Promise.all([
        // Its own estimates: counting each part exactly asks its provider every time.
        within(() => query.getContextUsage({ detail: "summary" })),
        within(() => query.mcpServerStatus()),
        within(() => query.supportedAgents()),
        within(() => query.supportedCommands()),
        within(() => query.initializationResult()),
        within(() => this.host.settings(this.host.folder())),
        this.said.version ?? within(() => this.host.version()),
      ]);
    if (this.said.fast === undefined && started?.fast_mode_state !== undefined)
      this.said.fast = started.fast_mode_state !== "off";
    this.said.style ??= started?.output_style;
    const about = new Map(
      (commands ?? []).map((command) => [command.name, command.description]),
    );
    const skills =
      usage?.skills?.skillFrontmatter.map((skill) => skill.name) ??
      this.said.skills ??
      [];
    const ways: HarnessWay[] = [];
    if (this.said.fast !== undefined)
      ways.push({
        key: "fast",
        label: "Fast",
        about: "Same model, answers sooner, costs more",
        value: this.said.fast,
        near: true,
      });
    ways.push({
      key: "thinking",
      label: "Thinking",
      about: "Reasons before it answers",
      value: this.thinking ?? settings?.alwaysThinkingEnabled !== false,
      near: true,
    });
    const styles = started?.available_output_styles ?? [];
    if (styles.length && this.said.style !== undefined)
      ways.push({
        key: "style",
        label: "Answers",
        about: "Its output style",
        value: this.said.style,
        options: Object.fromEntries(styles.map((style) => [style, style])),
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
        .map((server) => ({
          name: server.name,
          status: SERVER_STATUS[server.status] ?? "failed",
          tools: server.tools?.length ?? 0,
          ...(server.error ? { error: server.error } : {}),
          can: ["switch", "again"],
        })),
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
    await this.apply(change);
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
        await query.applyFlagSettings({ fastMode: value });
        this.said.fast = value;
      } else if (way === "thinking" && typeof value === "boolean") {
        // No limit of ours: on, it thinks as much as its model does by itself.
        await query.setMaxThinkingTokens(value ? null : 0);
        this.thinking = value;
      } else if (way === "auto_compact" && typeof value === "boolean")
        await query.applyFlagSettings({ autoCompactEnabled: value });
      else if (way === "style" && typeof value === "string") {
        const { available_output_styles: styles = [] } =
          await query.initializationResult();
        if (!styles.includes(value)) throw refused;
        // Claude Code keeps it itself, in the folder's own settings.
        await query.updateSettings("localSettings", { outputStyle: value });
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
