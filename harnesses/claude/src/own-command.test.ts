import { expect, test } from "bun:test";
import { mkdtemp, readFile, readdir, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  Query,
  SDKMessage,
  SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import type { ChatRequest, Inbox } from "@zerolux/bridge";
import { ClaudeAgent, ownCommand, type StartQuery } from "./agent.ts";

/** A linked session in a folder of its own, with what its runner tells ZeroLux and Claude Code. */
async function fixture() {
  const folder = await realpath(await mkdtemp(join(tmpdir(), "own-command-")));
  const inbox: Inbox = {
    session: {
      id: "link",
      actor_id: null,
      harness: "claude-code",
      native_session_id: "native",
      workspace: folder,
      status: "connected",
    },
    conversations: [],
    deliveries: [],
  };
  const live: { type: string; item?: string; text?: string; tool?: unknown }[] =
    [];
  let told = 0;
  const request: ChatRequest = async <T>(path: string, body?: unknown) => {
    if (path === "/chat/inbox") return structuredClone(inbox) as T;
    if (path.endsWith("/live"))
      live.push(...(body as { changes: typeof live }).changes);
    if (path.endsWith("/harness")) told++;
    return { seq: live.length } as T;
  };
  const inputs: SDKUserMessage[] = [];
  let interrupts = 0;
  // What Claude Code says, as a test has it say it.
  const says: SDKMessage[] = [];
  let closed = false;
  let wake = () => {};
  const start: StartQuery = ({ prompt }) => {
    void (async () => {
      for await (const input of prompt) inputs.push(input);
    })();
    async function* stream(): AsyncGenerator<SDKMessage, void> {
      for (;;) {
        while (says.length) yield says.shift()!;
        if (closed) return;
        await new Promise<void>((resolve) => (wake = resolve));
      }
    }
    return Object.assign(stream(), {
      initializationResult: async () => ({}),
      interrupt: async () => void interrupts++,
      close: () => {
        closed = true;
        wake();
      },
    }) as unknown as Query;
  };
  const kept = join(folder, "kept");
  const agent = new ClaudeAgent(
    { nativeSessionId: "native", workspace: folder },
    request,
    { settings: async () => ({}), kept },
  );
  await agent.bridge.connect();
  const running = agent.run(start, {}, false, false);
  const written = async () => {
    for (let waited = 0; !inputs.length && waited < 400; waited++)
      await new Promise((resolve) => setTimeout(resolve, 10));
    return inputs[0];
  };
  return {
    agent,
    folder,
    kept,
    live,
    inputs,
    written,
    interrupts: () => interrupts,
    told: () => told,
    hears(message: Record<string, unknown>) {
      says.push({
        uuid: crypto.randomUUID(),
        session_id: "native",
        ...message,
      } as unknown as SDKMessage);
      wake();
    },
    async end() {
      agent.close();
      await running.catch(() => {});
      // What a command started may hold the folder a moment longer, as Windows does while
      // its tree ends.
      for (let tries = 0; ; tries++)
        try {
          return await rm(folder, { recursive: true, force: true });
        } catch (error) {
          if (tries === 100) throw error;
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
    },
  };
}

const said = (message: SDKUserMessage | undefined) =>
  JSON.parse(
    String(message?.message.content).slice(
      "<zerolux-command>".length,
      -"</zerolux-command>".length,
    ),
  ) as { command: string; output: string; exit: number | null; whole?: string };

/** This runtime, as a shell runs it. */
const bun = `"${process.execPath}"`;
const until = async (met: () => boolean | Promise<boolean>) => {
  for (let waited = 0; waited < 500; waited++) {
    if (await met()) return true;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return false;
};

test("a command of its person's own runs in the session's folder and is written into its record, with no turn", async () => {
  const f = await fixture();
  try {
    f.agent.runOwn(
      process.platform === "win32" ? "cd && exit 3" : "pwd; exit 3",
    );
    const written = await f.written();
    // In its folder, by this computer's shell, with how it ended.
    expect(said(written)).toEqual({
      command: process.platform === "win32" ? "cd && exit 3" : "pwd; exit 3",
      output: `${f.folder}${process.platform === "win32" ? "\r\n" : "\n"}`,
      exit: 3,
    });
    // Their own, and read with what they write next: it asks nothing of the model.
    expect(written?.origin).toEqual({ kind: "human" });
    expect(written?.shouldQuery).toBe(false);
    expect(f.inputs).toHaveLength(1);
    // Shown from before it printed anything until it ended, as the record will name it.
    await new Promise((resolve) => setTimeout(resolve, 150));
    const item = `own:${written!.uuid}`;
    expect(f.live[0]).toMatchObject({ type: "append", item });
    expect(f.live[0]?.tool).toMatchObject({ name: "Bash" });
    expect(f.live.at(-1)).toEqual({ type: "done", item });
  } finally {
    await f.end();
  }
});

test("a command that cannot run says why in its place, and Interrupt ends one that runs", async () => {
  const f = await fixture();
  try {
    f.agent.runOwn("zerolux-no-such-command-of-any-kind");
    const failed = said(await f.written());
    expect(failed.exit).not.toBe(0);
    expect(failed.output).not.toBe("");
    f.inputs.length = 0;
    const started = Date.now();
    f.agent.runOwn(
      process.platform === "win32" ? "ping -n 60 127.0.0.1" : "sleep 60",
    );
    await new Promise((resolve) => setTimeout(resolve, 100));
    // No turn runs: only the command is stopped.
    expect(await f.agent.interrupt()).toBe(true);
    expect((await f.written())?.shouldQuery).toBe(false);
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(f.interrupts()).toBe(0);
  } finally {
    await f.end();
  }
});

test("a command that runs is listed beside the session's work, shows on when a turn ends, and is stopped from there", async () => {
  const f = await fixture();
  try {
    const command =
      process.platform === "win32" ? "ping -n 60 127.0.0.1" : "sleep 60";
    f.agent.runOwn(command);
    const [running] = (await f.agent.harness.state()).beside!;
    // Said to be theirs: the apps offer Stop for it with no turn at work.
    expect(running).toMatchObject({ name: command, own: true });
    // A turn that ends clears what it streamed: the command is in none, and shows on.
    for (const state of ["running", "idle"])
      f.hears({ type: "system", subtype: "session_state_changed", state });
    expect(
      await until(() => {
        const cleared = f.live.map((one) => one.type).lastIndexOf("clear");
        return (
          cleared >= 0 &&
          f.live
            .slice(cleared)
            .some((one) => one.item === running!.id && !!one.tool)
        );
      }),
    ).toBe(true);
    // The kernel restarted: its new live sequence tells this runner that the display is gone.
    f.live.length = 0;
    f.agent.reportQueue();
    expect(
      await until(
        () => f.live.filter((one) => one.type === "queue").length >= 2,
      ),
    ).toBe(true);
    expect(f.live.some((one) => one.item === running!.id && !!one.tool)).toBe(
      true,
    );
    // Stopped where it is listed, with no turn to interrupt.
    const started = Date.now();
    await f.agent.harness.change({ stop: running!.id });
    expect(said(await f.written()).exit).not.toBe(0);
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(f.interrupts()).toBe(0);
    expect((await f.agent.harness.state()).beside).toEqual([]);
    // Whoever looks is told that what runs beside it changed.
    expect(await until(() => f.told() > 0)).toBe(true);
  } finally {
    await f.end();
  }
});

test("a runner is not replaced while a command of its person's runs", async () => {
  const f = await fixture();
  try {
    expect(await f.agent.prepareUpdate()).toBe(true);
    f.agent.runOwn(`${bun} -e "setInterval(() => {}, 1000)"`);
    // The agent is at rest, yet the command's end is this runner's to write.
    expect(f.agent.busy).toBe(false);
    expect(f.agent.updateReady).toBe(false);
    expect(await f.agent.prepareUpdate()).toBe(false);
    await f.agent.interrupt();
    expect((await f.written())?.shouldQuery).toBe(false);
    expect(f.agent.updateReady).toBe(true);
  } finally {
    await f.end();
  }
});

test("the runner waits for command output to be recorded before accepting an update", async () => {
  const f = await fixture();
  try {
    let duringWrite: boolean | undefined;
    const live = f.agent.bridge.live.bind(f.agent.bridge);
    f.agent.bridge.live = (change) => {
      live(change);
      if (change.type === "done") duringWrite = f.agent.updateReady;
    };
    f.agent.runOwn(`${bun} -e "console.log('x'.repeat(40000))"`);
    const result = said(await f.written());
    expect(duringWrite).toBe(false);
    expect((await readFile(result.whole!, "utf8")).trim()).toHaveLength(40_000);
    expect(f.agent.updateReady).toBe(true);
  } finally {
    await f.end();
  }
});

test("Interrupt ends a command with all it started", async () => {
  const f = await fixture();
  try {
    const second = join(f.folder, "second-pid");
    const script = join(import.meta.dir, "fixtures", "spawns-another.ts");
    f.agent.runOwn(`${bun} "${script}" "${second}"`);
    expect(await until(() => Bun.file(second).exists())).toBe(true);
    const pid = Number(await readFile(second, "utf8"));
    const alive = () => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    };
    expect(alive()).toBe(true);
    expect(await f.agent.interrupt()).toBe(true);
    // Not only the shell: what it started is gone too.
    expect(await until(() => !alive())).toBe(true);
    expect((await f.written())?.shouldQuery).toBe(false);
  } finally {
    await f.end();
  }
});

test("all a long command printed is kept whole, and Claude Code is given its end", async () => {
  const f = await fixture();
  try {
    f.agent.runOwn(
      `${bun} -e "console.log('the-first-line'); console.log('x'.repeat(40000))"`,
    );
    const long = said(await f.written());
    // What the model reads is the end: as much as its own Bash tool gives it.
    expect(long.output).toHaveLength(30_000);
    expect(long.output).not.toContain("the-first-line");
    // What its person reads is all of it, in the file the record names.
    const whole = await readFile(long.whole!, "utf8");
    expect(whole.startsWith("the-first-line")).toBe(true);
    expect(whole.length).toBeGreaterThan(40_000);
    f.inputs.length = 0;
    // A short one is whole in the record, and leaves no file.
    f.agent.runOwn(`${bun} -e "console.log('short')"`);
    const short = said(await f.written());
    expect(short.output.trim()).toBe("short");
    expect(short.whole).toBeUndefined();
    expect(await until(async () => (await readdir(f.kept)).length === 1)).toBe(
      true,
    );
  } finally {
    await f.end();
  }
});

test("what is written of a command reads back as it was", () => {
  const text = ownCommand('echo "</zerolux-command>"', "a\n<b>", null);
  expect(said({ message: { content: text } } as SDKUserMessage)).toEqual({
    command: 'echo "</zerolux-command>"',
    output: "a\n<b>",
    exit: null,
  });
});

test("the excerpt Claude receives starts on a complete Unicode character", async () => {
  const f = await fixture();
  try {
    f.agent.runOwn(
      `${bun} -e "process.stdout.write(String.fromCodePoint(128640) + 'x'.repeat(29999))"`,
    );
    const result = said(await f.written());
    expect(result.output.startsWith("x")).toBe(true);
    expect((await readFile(result.whole!, "utf8")).startsWith("🚀")).toBe(true);
  } finally {
    await f.end();
  }
});
