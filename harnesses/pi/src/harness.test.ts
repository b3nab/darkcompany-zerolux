import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { appendFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { TreeEntry } from "./branches.ts";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { PiHarness, type AskPi } from "./harness.ts";

/** A pi session with what it lists, and a host that notes what pi is asked. */
function fixture(
  hosted = true,
  cwd = "/work",
  files: () => string[] | undefined = () => [
    "/home/AGENTS.md",
    "/work/AGENTS.md",
  ],
) {
  const asked: Record<string, unknown>[] = [];
  const live: Record<string, unknown>[] = [];
  let told = 0;
  // What its host hears pi run: nothing, unless a test says so.
  let hears: string[] | Promise<string[]> = [];
  // pi's own tree, and where it was asked to stand: empty, unless a test fills it.
  const tree: { entries: TreeEntry[]; leaf: string | null; file?: string } = {
    entries: [],
    leaf: null,
  };
  let go = async (_entry: string) => {};
  const running = { autoCompactionEnabled: true, steeringMode: "all" };
  let retries = true;
  const ask: AskPi = async (command, wait = true) => {
    asked.push({ ...command, ...(wait ? {} : { wait }) });
    if (command.type === "get_session_stats")
      return { tokens: { total: 44_555 }, cost: 0 };
    if (command.type === "set_auto_compaction")
      running.autoCompactionEnabled = command.enabled as boolean;
    if (command.type === "set_steering_mode")
      running.steeringMode = command.mode as string;
    if (command.type === "set_auto_retry") retries = command.enabled as boolean;
    if (command.type === "export_html") {
      await Bun.write(command.outputPath as string, "<title>pi's page</title>");
      return { path: command.outputPath };
    }
    return wait ? { ...running } : undefined;
  };
  const harness = new PiHarness(
    {
      cwd,
      commands: () =>
        [
          {
            name: "skill:find-skills",
            description: "Finds skills",
            source: "skill",
          },
          { name: "review", description: "A prompt", source: "prompt" },
          { name: "zerolux-chat", source: "extension" },
        ] as ReturnType<PiHarness["session"]["commands"]>,
      files,
      tree: () => tree,
      go: (entry) => go(entry),
      live: (change) => void live.push(change),
      changed: () => void told++,
    },
    hosted ? { ask, running: async () => hears } : undefined,
    () => ({ compacts: false, retries, steering: "one-at-a-time" }),
    "0.87.1",
  );
  return {
    harness,
    asked,
    live,
    told: () => told,
    hostHears: (ids: typeof hears) => void (hears = ids),
    tree,
    goes: (to: typeof go) => void (go = to),
  };
}

const ways = (state: Awaited<ReturnType<PiHarness["state"]>>) =>
  Object.fromEntries(state.ways.map((way) => [way.key, way.value]));

test("what a pi session holds is what pi itself lists, and nothing it has not", async () => {
  const { harness } = fixture();
  const state = await harness.state();
  expect(state.version).toBe("0.87.1");
  // Its skills, as they are typed after /skill:, among its commands.
  expect(state.skills).toEqual([
    { name: "find-skills", about: "Finds skills", on: true, fixed: true },
  ]);
  expect(state.memory).toEqual([
    { path: "/home/AGENTS.md" },
    { path: "/work/AGENTS.md" },
  ]);
  // As the running pi says them, before what it keeps in its files.
  expect(ways(state)).toEqual({
    auto_compact: true,
    auto_retry: true,
    steering: "all",
  });
  expect(state).toMatchObject({
    context: [],
    servers: [],
    agents: [],
    hooks: [],
    next: null,
  });
  expect(state.branches).toBeUndefined();
  // Under its host, its person's own commands run in its folder.
  expect(state.shell).toBe(true);
});

test("pi lists its instructions before the first turn and on reopening", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-instructions-"));
  const previous = process.env.PI_CODING_AGENT_DIR;
  const work = join(root, "work");
  await mkdir(work);
  const path = join(work, "AGENTS.md");
  await writeFile(path, "fixture only");
  let prompt: string[] | undefined;
  const session = () => fixture(false, work, () => prompt).harness;
  try {
    process.env.PI_CODING_AGENT_DIR = root;
    const first = session();
    expect((await first.state()).memory).toContainEqual({ path });
    prompt = [];
    expect((await first.state()).memory).toEqual([]);
    prompt = undefined;
    expect((await session().state()).memory).toContainEqual({ path });
    process.argv.push("--no-context-files");
    try {
      expect((await session().state()).memory).toEqual([]);
    } finally {
      process.argv.pop();
    }
  } finally {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
    await rm(root, { recursive: true, force: true });
  }
});

test("pi reports native session totals and accounts for terminal work without an RPC host", async () => {
  const entries = [
    {
      type: "message",
      message: {
        role: "assistant",
        usage: { totalTokens: 10, cost: { total: 0.1 } },
      },
    },
    {
      type: "message",
      message: { role: "toolResult", usage: { totalTokens: 4 } },
    },
    { type: "compaction", usage: { totalTokens: 5 } },
    { type: "branch_summary", usage: { totalTokens: 6 } },
    { type: "usage", usage: { totalTokens: 7 } },
  ];
  const ctx = {
    getContextUsage: () => ({ tokens: 100, contextWindow: 200_000 }),
    sessionManager: { getEntries: () => entries },
  } as unknown as ExtensionContext;
  const hosted = fixture();
  await hosted.harness.reportUsage(ctx);
  expect(hosted.asked).toEqual([{ type: "get_session_stats" }]);
  expect(hosted.live).toEqual([
    {
      type: "usage",
      context_tokens: 100,
      context_window: 200_000,
      total_tokens: 44_555,
      cost_usd: 0,
    },
  ]);
  const terminal = fixture(false);
  await terminal.harness.reportUsage(ctx);
  expect(terminal.live[0]).toMatchObject({ total_tokens: 32, cost_usd: 0.1 });
  entries.length = 0;
  await terminal.harness.reportUsage(ctx);
  expect(terminal.live[1]).toMatchObject({ total_tokens: 0, cost_usd: 0 });
});

test("the session total survives a missing pi context counter", async () => {
  const { harness, live } = fixture();
  await harness.reportUsage({} as ExtensionContext);
  expect(live).toEqual([
    {
      type: "usage",
      context_tokens: null,
      context_window: null,
      total_tokens: 44_555,
      cost_usd: 0,
    },
  ]);
});

test("a change is one of pi's own commands, and what holds is what pi says after", async () => {
  const { harness, asked } = fixture();
  expect(
    ways(await harness.change({ way: "auto_compact", value: false })),
  ).toMatchObject({
    auto_compact: false,
  });
  expect(
    ways(await harness.change({ way: "auto_retry", value: false })),
  ).toMatchObject({
    auto_retry: false,
  });
  expect(
    ways(await harness.change({ way: "steering", value: "one-at-a-time" })),
  ).toMatchObject({ steering: "one-at-a-time" });
  expect(asked.filter((command) => command.type !== "get_state")).toEqual([
    { type: "set_auto_compaction", enabled: false },
    { type: "set_auto_retry", enabled: false },
    // What is steered and what follows a turn are delivered the same way.
    { type: "set_steering_mode", mode: "one-at-a-time" },
    { type: "set_follow_up_mode", mode: "one-at-a-time" },
  ]);
  const before = asked.length;
  for (const change of [
    { way: "steering", value: "sometimes" },
    { way: "fast", value: true },
    { server: "linear", to: "off" },
    { skill: "find-skills", on: false },
    { folder: "/other" },
    { branch: { at: 1, to: 2 } },
  ])
    await expect(harness.change(change)).rejects.toThrow();
  expect(asked).toHaveLength(before);
});

test("its person's own command is pi's bash, started and stopped through its host", async () => {
  const { harness, asked } = fixture();
  await harness.shell("git status");
  expect(await harness.stopShell()).toBe(true);
  expect(asked).toEqual([
    {
      type: "bash",
      command: "git status",
      id: expect.any(String),
      wait: false,
    },
    { type: "abort_bash", wait: false },
  ]);
});

test("a command that runs shows what it prints, is listed beside pi's work and is stopped from there", async () => {
  const f = fixture();
  await f.harness.shell("bun test");
  const id = f.asked[0]!.id as string;
  f.hostHears([id]);
  const item = `own:${id}`;
  const tool = {
    name: "Bash",
    input: { command: "bun test", description: "Run by you" },
  };
  // Shown from before it prints anything, then with what its host hears pi say of it.
  f.harness.heard(id, "1 pass\n");
  expect(f.live).toEqual([
    { type: "append", item, kind: "output", text: "", tool },
    { type: "append", item, kind: "output", text: "1 pass\n", tool },
  ]);
  expect((await f.harness.state()).beside).toEqual([
    { id: item, name: "bun test", own: true },
  ]);
  // A turn that ends clears what showed: one that runs is in none, and shows on.
  f.harness.shown();
  expect(f.live.at(-1)).toEqual({
    type: "set",
    item,
    kind: "output",
    text: "1 pass\n",
    tool,
  });
  f.harness.heard(id, "2 pass\n");
  f.harness.shown();
  expect(f.live.at(-1)).toMatchObject({
    type: "set",
    text: "1 pass\n2 pass\n",
  });
  // Stopped where it is listed: pi ends the command it runs.
  const before = f.asked.length;
  await f.harness.change({ stop: item });
  expect(f.asked.slice(before)).toContainEqual({
    type: "abort_bash",
    wait: false,
  });
  await expect(f.harness.change({ stop: "own:another" })).rejects.toThrow();
  // Ended, it is neither shown nor listed, and whoever looks was told each time.
  f.harness.heard(id, "", true);
  expect(f.live.at(-1)).toEqual({ type: "done", item });
  expect((await f.harness.state()).beside).toEqual([]);
  expect(f.told()).toBe(2);
  // What is said of one that does not run changes nothing.
  f.harness.heard(id, "late");
  expect(f.live.at(-1)).toEqual({ type: "done", item });
});

test("a command whose end was not heard is not listed once its host says it runs no more", async () => {
  const f = fixture();
  await f.harness.shell("sleep 1");
  const id = f.asked[0]!.id as string;
  f.hostHears([id]);
  expect((await f.harness.state()).beside).toHaveLength(1);
  f.hostHears([]);
  expect((await f.harness.state()).beside).toEqual([]);
  expect(f.live.at(-1)).toEqual({ type: "done", item: `own:${id}` });
});

test("a delayed list of running commands cannot end a newer command", async () => {
  const f = fixture();
  await f.harness.shell("first");
  const held = Promise.withResolvers<string[]>();
  f.hostHears(held.promise);
  const reading = f.harness.state();
  await f.harness.shell("second");
  held.resolve([]);
  await reading;
  f.hostHears([f.asked[1]!.id as string]);
  expect((await f.harness.state()).beside?.map((one) => one.name)).toEqual([
    "second",
  ]);
});

test("its page is pi's own export, written aside and gone once it is read", async () => {
  const { harness, asked } = fixture();
  expect((await harness.state()).exports).toBe(true);
  expect(await harness.page()).toBe("<title>pi's page</title>");
  const [made] = asked.filter((command) => command.type === "export_html");
  const written = made!.outputPath as string;
  // Never in the session's folder, and nothing of it stays.
  expect(written.startsWith("/work")).toBe(false);
  expect(existsSync(dirname(written))).toBe(false);
});

test("a pi in a terminal says what it holds, and takes no change or command from here", async () => {
  const { harness } = fixture(false);
  const state = await harness.state();
  expect(state.skills).toHaveLength(1);
  expect(state.ways).toEqual([]);
  // Nothing says it runs their commands: the apps offer none there.
  expect(state.shell).toBeUndefined();
  expect(state.exports).toBeUndefined();
  await expect(
    harness.change({ way: "auto_compact", value: false }),
  ).rejects.toThrow();
  await expect(harness.shell("ls")).rejects.toThrow();
  await expect(harness.page()).rejects.toThrow();
});

test("the ways taken from an input are said at its place in the record, and pi goes to one by its own tree", async () => {
  const folder = await mkdtemp(join(tmpdir(), "pi-ways-"));
  try {
    const f = fixture();
    const file = join(folder, "session.jsonl");
    const place = new Map<string, number>();
    let size = 0;
    const add = async (entry: TreeEntry) => {
      const line = `${JSON.stringify(entry)}\n`;
      await appendFile(file, line);
      place.set(entry.id, size);
      size += Buffer.byteLength(line);
      f.tree.entries.push(entry);
      f.tree.leaf = entry.id;
    };
    await writeFile(file, "");
    f.tree.file = file;
    const message = (id: string, parentId: string | null, role: string) =>
      add({ id, parentId, type: "message", message: { role } });
    const note = (id: string, parentId: string) =>
      add({ id, parentId, type: "custom", customType: "zerolux-leaf" });
    await message("u1", null, "user");
    await message("a1", "u1", "assistant");
    // Nothing is said of ways while there is one.
    expect((await f.harness.state()).branches).toBeUndefined();
    await message("u2", "a1", "user");
    await message("a2", "u2", "assistant");
    await note("edit", "a1");
    await message("u3", "edit", "user");
    await message("a3", "u3", "assistant");
    expect((await f.harness.state()).branches).toEqual([
      { at: place.get("u3")!, now: 2, of: 2 },
    ]);
    // pi stands where it is asked to, and its record says so, as its extension writes it.
    const gone: string[] = [];
    f.goes(async (entry) => {
      gone.push(entry);
      await note("stand", entry);
    });
    const at = place.get("u3")!;
    // The way it is on: there is nowhere to go.
    await f.harness.change({ branch: { at, to: 2 } });
    expect(gone).toEqual([]);
    const after = await f.harness.change({ branch: { at, to: 1 } });
    expect(gone).toEqual(["a2"]);
    expect(after.branches).toEqual([{ at: place.get("u2")!, now: 1, of: 2 }]);
    // No such way, and no input there: refused, and pi is not moved.
    await expect(
      f.harness.change({ branch: { at: place.get("u2")!, to: 3 } }),
    ).rejects.toThrow();
    await expect(
      f.harness.change({ branch: { at: place.get("a1")!, to: 1 } }),
    ).rejects.toThrow();
    expect(gone).toEqual(["a2"]);
    // What pi refuses, as while it works, is refused.
    f.goes(async () => {
      throw new Error("at work");
    });
    await expect(
      f.harness.change({ branch: { at: place.get("u2")!, to: 2 } }),
    ).rejects.toThrow();
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
