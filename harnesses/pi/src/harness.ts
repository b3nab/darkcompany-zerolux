import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  getAgentDir,
  SettingsManager,
  VERSION,
  type ExtensionAPI,
} from "@earendil-works/pi-coding-agent";
import {
  harnessChange,
  type HarnessState,
  type HarnessWay,
} from "@zerolux/bridge";

/**
 * One of pi's own RPC commands, asked of the host ZeroLux runs this pi under: its answer's
 * data, or nothing when it is only started (`wait` false). A pi in a terminal has no host.
 */
export type AskPi = (
  command: { type: string } & Record<string, unknown>,
  wait?: boolean,
) => Promise<Record<string, unknown> | undefined>;

/** How pi delivers what was written to it while it worked. */
const MODES = { "one-at-a-time": "One at a time", all: "All together" };

/** pi's settings for a folder as it keeps them itself, read from where it keeps them. */
export type ReadPiSettings = (folder: string) => {
  compacts: boolean;
  retries: boolean;
  steering: string;
};
export const keptSettings: ReadPiSettings = (folder) => {
  const settings = SettingsManager.create(folder, getAgentDir());
  return {
    compacts: settings.getCompactionEnabled(),
    retries: settings.getRetryEnabled(),
    steering: settings.getSteeringMode(),
  };
};

/** The session, as its extension sees it. */
export interface PiSession {
  cwd: string;
  /** pi's commands, its skills among them. */
  commands: ExtensionAPI["getCommands"];
  /** The files pi built its last prompt's instructions from; none before its first turn. */
  files(): string[];
}

/**
 * What a pi session holds besides its words, as pi's own interfaces give it: its skills and
 * instruction files from the session itself, and, under ZeroLux's host, the ways it works
 * that pi's RPC lets one change. pi's public interface has no servers, subagents or hooks.
 */
export class PiHarness {
  constructor(
    private readonly session: PiSession,
    private readonly ask?: AskPi,
    private readonly settings: ReadPiSettings = keptSettings,
    private readonly version = VERSION,
  ) {}

  async state(): Promise<HarnessState> {
    const ways: HarnessWay[] = [];
    if (this.ask) {
      // As the running pi has them; whether it retries is only in what it keeps.
      const [running, kept] = await Promise.all([
        this.ask({ type: "get_state" }).catch(() => undefined),
        Promise.resolve()
          .then(() => this.settings(this.session.cwd))
          .catch(() => undefined),
      ]);
      const compacts = running?.autoCompactionEnabled ?? kept?.compacts;
      const steering = running?.steeringMode ?? kept?.steering;
      if (typeof compacts === "boolean")
        ways.push({
          key: "auto_compact",
          label: "Compact when full",
          about: "Summarizes older work by itself",
          value: compacts,
        });
      if (kept)
        ways.push({
          key: "auto_retry",
          label: "Try again after an error",
          about: "When its provider does not answer",
          value: kept.retries,
        });
      if (typeof steering === "string")
        ways.push({
          key: "steering",
          label: "Words sent while it works",
          about: "All at once, or one after another",
          value: steering,
          options: MODES,
        });
    }
    return {
      version: this.version,
      // pi says how full it is, not with what.
      context: [],
      servers: [],
      skills: this.session
        .commands()
        .filter((command) => command.source === "skill")
        .map((command) => ({
          // As it is typed after `/skill:`.
          name: command.name.replace(/^skill:/, ""),
          about: command.description ?? "",
          on: true,
          fixed: true,
        })),
      agents: [],
      memory: this.session.files().map((path) => ({ path })),
      hooks: [],
      ways,
      next: null,
      // Its person's own commands are pi's `bash` and its page is pi's `export_html`, which
      // only its host can ask it for.
      ...(this.ask ? { shell: true, exports: true } : {}),
    };
  }

  /** One change, taken by the pi that runs through its own RPC; then what it holds. */
  async change(input: unknown): Promise<HarnessState> {
    const change = harnessChange(input);
    const refused = new Error("pi does not offer this");
    if (!this.ask || !("way" in change)) throw refused;
    const { way, value } = change;
    if (way === "auto_compact" && typeof value === "boolean")
      await this.ask({ type: "set_auto_compaction", enabled: value });
    else if (way === "auto_retry" && typeof value === "boolean")
      await this.ask({ type: "set_auto_retry", enabled: value });
    else if (
      way === "steering" &&
      typeof value === "string" &&
      value in MODES
    ) {
      // What is steered and what follows a turn are delivered the same way.
      await this.ask({ type: "set_steering_mode", mode: value });
      await this.ask({ type: "set_follow_up_mode", mode: value });
    } else throw refused;
    return this.state();
  }

  /**
   * A command its person runs themselves in the session's folder, by pi's own `bash`:
   * started, with its output in the session's record, which pi reads with its next prompt.
   */
  async shell(command: string) {
    if (!this.ask)
      throw new Error("pi runs its person's commands in its terminal");
    await this.ask({ type: "bash", command }, false);
  }

  /**
   * The session as a page, made by pi's own `export_html`: its text. pi writes a file, so
   * it is written aside, read, and gone: nothing is left in the session's folder.
   */
  async page() {
    if (!this.ask) throw new Error("pi does not offer this");
    const aside = await mkdtemp(join(tmpdir(), "zerolux-page-"));
    try {
      const made = await this.ask({
        type: "export_html",
        outputPath: join(aside, "session.html"),
      });
      return await readFile(String(made?.path), "utf8");
    } finally {
      await rm(aside, { recursive: true, force: true });
    }
  }

  /** Ends the command of its person's that runs, if one does. */
  async stopShell() {
    await this.ask?.({ type: "abort_bash" }, false).catch(() => {});
  }
}
