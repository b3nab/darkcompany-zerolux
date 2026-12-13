import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { isAbsolute, basename } from "node:path";
import { backoff } from "./chat-bridge.ts";

/** Owns only the Rust subscriber process, never the existing pi process. */
export class AgentLinkChild {
  private child?: ChildProcessWithoutNullStreams;
  private closed = false;
  private exit?: Promise<void>;
  private stopping?: Promise<void>;
  /** What it runs: a subscriber that ends by itself is started again just so. */
  private run?: { executable: string; base_url: string; token: string };
  /** Starts again in a row, and the timer of the next one. */
  private restarts = 0;
  private restartTimer?: ReturnType<typeof setTimeout>;

  constructor(
    private readonly invalidate: () => void,
    /** The subscriber ended by itself: whether it is starting again. */
    private readonly lost: (restarting: boolean) => void,
  ) {}

  async start(executable: string, base_url: string, token: string) {
    if (this.run || this.closed)
      throw new Error("LiveKit subscriber already started or closed");
    if (
      !isAbsolute(executable) ||
      ![
        "zerolux",
        "zerolux.exe",
        "zerolux-desktop",
        "zerolux-desktop.exe",
      ].includes(basename(executable))
    )
      throw new Error("Expected the installed ZeroLux executable");
    this.run = { executable, base_url, token };
    try {
      await this.spawn(true);
    } catch (error) {
      await this.stop();
      throw error;
    }
  }

  /** Runs the subscriber; settles once it joined, or could not. */
  private spawn(first = false) {
    const { executable, base_url, token } = this.run!;
    // Both installed hosts dispatch agent-link without starting a kernel or desktop UI.
    // Private pairing supplies that host binary; never shell/task data or harness argv.
    const child = spawn(executable, ["agent-link"], {
      stdio: ["pipe", "pipe", "pipe"],
      shell: false,
      windowsHide: true,
      // The subscriber needs neither model credentials nor the kernel's LiveKit API secret.
      env: Object.fromEntries(
        [
          "PATH",
          "HOME",
          "USERPROFILE",
          "TMPDIR",
          "TMP",
          "TEMP",
          "SYSTEMROOT",
          "WINDIR",
          "LANG",
          "LC_ALL",
          "SSL_CERT_FILE",
          "SSL_CERT_DIR",
        ].flatMap((name) =>
          process.env[name] === undefined
            ? []
            : [[name, process.env[name]!] as const],
        ),
      ),
    });
    this.child = child;
    this.exit = new Promise<void>((resolve) => {
      child.once("error", () => resolve());
      child.once("exit", () => resolve());
    });
    child.stdin.on("error", () => {});
    // Drain, but never propagate potentially sensitive subprocess diagnostics to UI/chat.
    child.stderr.resume();
    return new Promise<void>((resolve, reject) => {
      let buffer = "";
      let joinedAt = 0;
      let ended = false;
      const deadline = setTimeout(() => {
        reject(new Error("LiveKit subscriber did not join"));
        child.kill();
      }, 20_000);
      // One that ended starts again, unless what it printed cannot be trusted; the first one
      // that could not join is start's failure.
      const fail = (final = false) => {
        clearTimeout(deadline);
        if (!joinedAt) reject(new Error("LiveKit subscriber unavailable"));
        if (ended || this.closed || this.child !== child) return;
        ended = true;
        const restarting = !final && (!first || joinedAt > 0);
        this.lost(restarting);
        // One that stayed a while starts again soon; one that keeps ending waits longer each time.
        if (joinedAt && Date.now() - joinedAt >= 60_000) this.restarts = 0;
        if (restarting) this.again();
      };
      child.once("error", () => fail());
      child.once("exit", () => fail());
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        if (this.closed) return;
        buffer += chunk;
        let end: number;
        while ((end = buffer.indexOf("\n")) >= 0) {
          if (end > 64 * 1024) {
            fail(true);
            void this.stop();
            return;
          }
          const line = buffer.slice(0, end).replace(/\r$/, "");
          buffer = buffer.slice(end + 1);
          try {
            const record = JSON.parse(line);
            if (record.type !== "invalidate")
              throw new Error("Unexpected subscriber record");
          } catch {
            fail(true);
            void this.stop();
            return;
          }
          if (!joinedAt) {
            joinedAt = Date.now();
            clearTimeout(deadline);
            resolve();
          }
          this.invalidate();
        }
        if (Buffer.byteLength(buffer) > 64 * 1024) {
          fail(true);
          void this.stop();
        }
      });
      child.stdin.write(`${JSON.stringify({ base_url, token })}\n`);
    });
  }

  /**
   * The subscriber ended by itself: nothing would tell its link of what waits for it any more,
   * so it starts again, soon, then less often, until it is stopped.
   */
  private again() {
    if (this.closed || this.restartTimer) return;
    this.restartTimer = setTimeout(
      () => {
        this.restartTimer = undefined;
        if (!this.closed) this.spawn().catch(() => {});
      },
      backoff(this.restarts++),
    );
  }

  stop(): Promise<void> {
    if (this.stopping) return this.stopping;
    this.closed = true;
    clearTimeout(this.restartTimer);
    this.stopping = this.shutdown();
    return this.stopping;
  }

  private async shutdown() {
    if (!this.child || !this.exit) return;
    this.child.stdin.end();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = (ms: number) =>
      new Promise<"timeout">((resolve) => {
        timer = setTimeout(() => resolve("timeout"), ms);
      });
    if ((await Promise.race([this.exit, deadline(3000)])) === "timeout") {
      this.child.kill("SIGTERM");
      if ((await Promise.race([this.exit, deadline(1000)])) === "timeout")
        this.child.kill("SIGKILL");
    }
    if (timer) clearTimeout(timer);
    await this.exit;
  }
}
