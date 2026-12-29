import { expect, test } from "bun:test";
import { mkdtemp, realpath, rm } from "node:fs/promises";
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
  const request: ChatRequest = async <T>(path: string, body?: unknown) => {
    if (path === "/chat/inbox") return structuredClone(inbox) as T;
    if (path.endsWith("/live"))
      live.push(...(body as { changes: typeof live }).changes);
    return { seq: live.length } as T;
  };
  const inputs: SDKUserMessage[] = [];
  let interrupts = 0;
  const start: StartQuery = ({ prompt }) => {
    void (async () => {
      for await (const input of prompt) inputs.push(input);
    })();
    let end!: () => void;
    const closed = new Promise<void>((resolve) => (end = resolve));
    async function* stream(): AsyncGenerator<SDKMessage, void> {
      await closed;
    }
    return Object.assign(stream(), {
      initializationResult: async () => ({}),
      interrupt: async () => void interrupts++,
      close: end,
    }) as unknown as Query;
  };
  const agent = new ClaudeAgent(
    { nativeSessionId: "native", workspace: folder },
    request,
    { settings: async () => ({}) },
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
    live,
    inputs,
    written,
    interrupts: () => interrupts,
    async end() {
      agent.close();
      await running.catch(() => {});
      await rm(folder, { recursive: true, force: true });
    },
  };
}

const said = (message: SDKUserMessage | undefined) =>
  JSON.parse(
    String(message?.message.content).slice(
      "<zerolux-command>".length,
      -"</zerolux-command>".length,
    ),
  ) as { command: string; output: string; exit: number | null };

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

test("what is written of a command reads back as it was", () => {
  const text = ownCommand('echo "</zerolux-command>"', "a\n<b>", null);
  expect(said({ message: { content: text } } as SDKUserMessage)).toEqual({
    command: 'echo "</zerolux-command>"',
    output: "a\n<b>",
    exit: null,
  });
});
