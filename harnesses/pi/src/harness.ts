import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  getAgentDir,
  loadProjectContextFiles,
  SettingsManager,
  VERSION,
  type ExtensionAPI,
  type ExtensionContext,
  type SessionStats,
} from "@earendil-works/pi-coding-agent";
import { randomUUID } from "node:crypto";
import { Places, Ways, type TreeEntry } from "./branches.ts";
import { piResumeArgs } from "./launch-args.ts";
import {
  harnessChange,
  outputTail,
  type HarnessState,
  type HarnessWay,
  type LiveChange,
} from "@zerolux/bridge";

/**
 * One of pi's own RPC commands, asked of the host ZeroLux runs this pi under: its answer's
 * data, or nothing when it is only started (`wait` false). A pi in a terminal has no host.
 */
export type AskPi = (
  command: { type: string } & Record<string, unknown>,
  wait?: boolean,
) => Promise<Record<string, unknown> | undefined>;

/** The host ZeroLux runs this pi under: a pi in a terminal has none. */
export interface PiHost {
  ask: AskPi;
  /**
   * The commands of its person's own it hears pi run now, by the name each was asked
   * under: only from a host that also says what they print and when they end.
   */
  running?(): Promise<string[]>;
}

/** What names a command of its person's own, where it shows and where it is listed. */
const OWN = "own:";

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
  /** The files pi built its latest prompt from. Unknown before its first turn. */
  files(): string[] | undefined;
  /** pi's own tree: its entries in the order written, the one it stands on, and its file. */
  tree(): { entries: TreeEntry[]; leaf: string | null; file?: string };
  /** Has pi stand on an entry of its tree, by its own navigation: refused while it works. */
  go(entry: string): Promise<void>;
  /** Shows what a command of its person's prints, while it runs. */
  live(change: LiveChange): void;
  /** It holds something else now, by itself: ZeroLux is told. */
  changed(): void;
}

/**
 * What a pi session holds besides its words, as pi's own interfaces give it: its skills and
 * instruction files from the session itself, and, under ZeroLux's host, the ways it works
 * that pi's RPC lets one change. pi's public interface has no servers, subagents or hooks.
 */
export class PiHarness {
  private readonly ask?: AskPi;
  /** The commands of its person's own that pi runs now, by the name each was asked under. */
  private running = new Map<string, { command: string; output: string }>();
  /** Those its host took: it says when each ends, and whether it still runs. */
  private taken = new Set<string>();
  private readonly places = new Places();
  private initialFiles?: string[];
  private usageRevision = 0;

  constructor(
    private readonly session: PiSession,
    private readonly host?: PiHost,
    private readonly settings: ReadPiSettings = keptSettings,
    private readonly version = VERSION,
  ) {
    this.ask = host?.ask;
  }

  get shellRunning() {
    return this.running.size > 0;
  }

  private files() {
    const prompt = this.session.files();
    if (prompt) return prompt;
    if (this.initialFiles) return this.initialFiles;
    const args = piResumeArgs(process.argv.slice(2));
    if (args.includes("--no-context-files") || args.includes("-nc")) return [];
    this.initialFiles = loadProjectContextFiles({
      cwd: this.session.cwd,
      agentDir: getAgentDir(),
    }).map(({ path }) => path);
    return this.initialFiles;
  }

  /** Session totals include tool calls and summaries, independently of the current window. */
  async reportUsage(ctx: ExtensionContext) {
    const revision = ++this.usageRevision;
    const stats: Partial<SessionStats> | undefined = this.ask
      ? await this.ask({ type: "get_session_stats" }).catch(() => undefined)
      : undefined;
    if (revision !== this.usageRevision) return;
    const usage = stats?.contextUsage ?? ctx.getContextUsage?.();
    let tokens = stats?.tokens?.total;
    let cost = stats?.cost;
    if (tokens === undefined || cost === undefined) {
      // Terminal sessions and earlier hosts have no stats RPC.
      let total = 0,
        spent = 0;
      for (const entry of ctx.sessionManager.getEntries()) {
        const source = entry.type === "message" ? entry.message : entry;
        if (!("usage" in source) || !source.usage) continue;
        total += source.usage.totalTokens ?? 0;
        spent += source.usage.cost?.total ?? 0;
      }
      tokens ??= total;
      cost ??= spent;
    }
    this.session.live({
      type: "usage",
      context_tokens: usage?.tokens ?? null,
      context_window: usage?.contextWindow ?? null,
      total_tokens: tokens,
      cost_usd: cost,
    });
  }

  async checkShells() {
    // One whose end was not heard is not listed for ever: its host says what still runs.
    if (this.taken.size && this.host?.running) {
      const asked = [...this.taken];
      const still = await this.host.running().catch(() => undefined);
      if (still)
        for (const id of asked)
          if (!still.includes(id)) this.heard(id, "", true);
    }
  }

  async state(): Promise<HarnessState> {
    const ways: HarnessWay[] = [];
    await this.checkShells();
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
    const { branches } = await this.ways();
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
      memory: this.files().map((path) => ({ path })),
      hooks: [],
      ways,
      next: null,
      ...(branches.length ? { branches } : {}),
      // Its person's own commands are pi's `bash` and its page is pi's `export_html`, which
      // only its host can ask it for.
      ...(this.ask ? { shell: true, exports: true } : {}),
      // Those that run: each is stopped there, with no turn to interrupt.
      ...(this.host?.running
        ? {
            beside: [...this.running].map(([id, { command }]) => ({
              id: OWN + id,
              name: command,
              own: true,
            })),
          }
        : {}),
    };
  }

  /** One change, taken by the pi that runs through its own RPC; then what it holds. */
  async change(input: unknown): Promise<HarnessState> {
    const change = harnessChange(input);
    const refused = new Error("pi does not offer this");
    if ("branch" in change) {
      const { at, to } = change.branch;
      const { tree, places, branches } = await this.ways();
      const taken = branches.find((branch) => branch.at === at);
      const input = [...places].find(([, place]) => place === at)?.[0];
      if (!taken || !input || to < 1 || to > taken.of) throw refused;
      // Already on it: there is nowhere to go.
      if (to !== taken.now) await this.session.go(tree.target(input, to)!);
      return this.state();
    }
    if (this.ask && "stop" in change && this.shows(change.stop)) {
      // pi runs one command of its person's at a time, and ends the one that runs.
      await this.ask({ type: "abort_bash" }, false);
      return this.state();
    }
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
    // A host that does not say when it ends is only asked to run it.
    if (!this.host?.running)
      return void (await this.ask({ type: "bash", command }, false));
    const id = randomUUID();
    this.running.set(id, { command, output: "" });
    // Shown from before it prints anything, and listed beside pi's work.
    this.heard(id, "");
    this.session.changed();
    try {
      await this.ask({ type: "bash", command, id }, false);
      if (this.running.has(id)) this.taken.add(id);
    } catch (error) {
      this.heard(id, "", true);
      throw error;
    }
  }

  /** What pi says of one of them, as its host hears it: what it printed, or that it ended. */
  heard(id: string, text: string, ended = false) {
    const running = this.running.get(id);
    if (!running) return;
    const item = OWN + id;
    if (!ended || text) {
      // Keep at least the tail the kernel shows (256 KiB), including across a turn.
      running.output = outputTail(running.output + text, 256 * 1024);
      this.show(item, running.command, text, "append");
    }
    if (!ended) return;
    this.running.delete(id);
    this.taken.delete(id);
    this.session.live({ type: "done", item });
    this.session.changed();
  }

  /**
   * The ways taken from its inputs, as pi's own tree has them, each at its input's place in
   * the session's record. One whose place is not known, as before pi wrote it, is left out.
   */
  private async ways() {
    const { entries, leaf, file } = this.session.tree();
    const tree = new Ways(entries, leaf);
    const found = tree.branches();
    const places =
      found.length && file
        ? await this.places.of(file).catch(() => undefined)
        : undefined;
    return {
      tree,
      places: places ?? new Map<string, number>(),
      branches: found.flatMap(({ input, now, of }) => {
        const at = places?.get(input);
        return at === undefined ? [] : [{ at, now, of }];
      }),
    };
  }

  private show(
    item: string,
    command: string,
    text: string,
    type: "append" | "set",
  ) {
    this.session.live({
      type,
      item,
      kind: "output",
      text,
      tool: { name: "Bash", input: { command, description: "Run by you" } },
    });
  }

  /** Those that run show on: a turn that ended cleared what showed, and they are in none. */
  shown() {
    for (const [id, { command, output }] of this.running)
      this.show(OWN + id, command, output, "set");
  }

  /** Whether `item` is one of its person's commands that runs, as listed beside its work. */
  private shows(item: string) {
    return item.startsWith(OWN) && this.running.has(item.slice(OWN.length));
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
    if (!this.ask) return false;
    const running = this.shellRunning;
    return this.ask({ type: "abort_bash" }, false).then(
      () => running,
      () => false,
    );
  }
}
