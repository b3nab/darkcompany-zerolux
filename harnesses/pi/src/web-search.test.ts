import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import webSearch, {
  abstractOf,
  claudeArgs,
  claudeResult,
  claudeSteps,
  codexArgs,
  codexSteps,
  formatResult,
  RESULT_MESSAGE,
  parseQuick,
  reportName,
  search,
  slugify,
  spawnRunner,
  type Deps,
  type Details,
  type RunOptions,
  type RunOutcome,
  type Runner,
} from "./web-search.ts";

const quick = {
  query: "latest tauri version",
  mode: "quick" as const,
  maxResults: 3,
};
const research = { ...quick, mode: "research" as const };
const answer = {
  answer:
    "Tauri 2.12.1 is the latest stable (source: https://crates.io/crates/tauri).",
  results: [
    {
      title: "tauri - crates.io",
      url: "https://crates.io/crates/tauri",
      snippet: "2.12.1",
    },
    {
      title: "Releases",
      url: "https://github.com/tauri-apps/tauri/releases",
      snippet: "v2.12.1",
    },
    {
      title: "Blog",
      url: "https://tauri.app/blog/tauri-2.12/",
      snippet: "2.12",
    },
    {
      title: "Extra",
      url: "https://example.com",
      snippet: "dropped by maxResults",
    },
  ],
};

/** Claude's stream-json: a web step, then the final result event. */
function claudeStream(result: unknown, extra: Record<string, unknown> = {}) {
  return [
    JSON.stringify({
      type: "assistant",
      message: {
        content: [
          { type: "tool_use", name: "WebSearch", input: { query: "tauri" } },
        ],
      },
    }),
    JSON.stringify({ type: "result", result, ...extra }),
  ].join("\n");
}

/** A fake CLI: records the call and answers like the real one would. */
function fakeRunner(
  reply: (
    cmd: string,
    args: string[],
    options: RunOptions,
  ) => Promise<Partial<RunOutcome>>,
) {
  const calls: { cmd: string; args: string[]; options: RunOptions }[] = [];
  const run: Runner = async (cmd, args, options) => {
    calls.push({ cmd, args, options });
    const outcome = await reply(cmd, args, options);
    // Like the real CLI, feed stdout line by line to the progress parser.
    for (const line of (outcome.stdout ?? "").split("\n"))
      if (line.trim()) options.onLine?.(line);
    return { code: 0, stdout: "", stderr: "", ...outcome };
  };
  return { run, calls };
}

async function withDeps(
  work: (deps: Deps, dir: string) => Promise<void>,
  run: Runner,
) {
  const dir = await mkdtemp(join(tmpdir(), "zerolux-web-search-test-"));
  const codexHome = join(dir, "codex");
  await Bun.write(join(codexHome, "auth.json"), "{}");
  try {
    await work(
      {
        run,
        researchDir: join(dir, "research"),
        codexHome,
        now: () => new Date("2001-02-03T15:04:05.678Z"),
      },
      dir,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("claude quick mode: isolated flags, prompt on stdin, cited JSON back", async () => {
  const fake = fakeRunner(async () => ({
    stdout: claudeStream(JSON.stringify(answer)),
  }));
  await withDeps(async (deps) => {
    const outcome = await search(
      "claude",
      { ...quick, model: "sonnet", effort: "low" },
      deps,
      undefined,
    );
    expect(outcome).toEqual({
      mode: "quick",
      answer: answer.answer,
      results: answer.results.slice(0, 3),
    });
    const [call] = fake.calls;
    expect(call?.cmd).toBe("claude");
    expect(call?.args).toContain("--setting-sources");
    expect(call?.args.join(" ")).toContain("--tools WebSearch,WebFetch");
    expect(call?.args).toContain("--strict-mcp-config");
    expect(call?.args.join(" ")).toContain("--model sonnet --effort low");
    expect(call?.args).toContain("--json-schema");
    expect(call?.options.stdin).toContain(quick.query);
    expect(call?.options.cwd).not.toBe(process.cwd());
    // It runs until it ends: no deadline of ours.
    expect(call?.options).not.toHaveProperty("timeoutMs");
  }, fake.run);
});

test("codex quick mode: isolated CODEX_HOME with auth and live web search, schema file, last message", async () => {
  // The workspace is gone once the search returns, so inspect it from inside the fake CLI.
  const seen: Record<string, string> = {};
  const fake = fakeRunner(async (_cmd, args, options) => {
    const flag = (name: string) => args[args.indexOf(name) + 1]!;
    await writeFile(flag("--output-last-message"), JSON.stringify(answer));
    const home = options.env.CODEX_HOME!;
    seen.home = home;
    seen.config = await readFile(join(home, "config.toml"), "utf8");
    seen.auth = await readFile(join(home, "auth.json"), "utf8");
    seen.schema = await readFile(flag("--output-schema"), "utf8");
    return {};
  });
  await withDeps(async (deps) => {
    const outcome = await search(
      "codex",
      { ...quick, model: "gpt-6-sol", effort: "high" },
      deps,
      undefined,
    );
    expect(outcome.mode).toBe("quick");
    const [call] = fake.calls;
    expect(call?.cmd).toBe("codex");
    expect(call?.args.slice(0, 2)).toEqual(["exec", "--ephemeral"]);
    expect(call?.args.join(" ")).toContain("--sandbox read-only");
    expect(call?.args.join(" ")).toContain(
      '--config model_reasoning_effort="high"',
    );
    expect(call?.args.join(" ")).toContain("--model gpt-6-sol");
    expect(seen.home).not.toBe(deps.codexHome);
    expect(seen.config).toBe('web_search = "live"\n');
    expect(seen.auth).toBe("{}");
    expect(JSON.parse(seen.schema!).required).toEqual(["answer", "results"]);
  }, fake.run);
});

test("research mode saves a Markdown report and returns its path with an abstract", async () => {
  const report =
    "# Tauri\n\nAbstract here.\n\n## Findings\n\nStable is 2.12.1 [1].\n\n## Sources\n\n1. https://crates.io/crates/tauri\n";
  const fake = fakeRunner(async () => ({
    stdout: claudeStream(report),
  }));
  await withDeps(async (deps) => {
    const outcome = await search("claude", research, deps, undefined);
    if (outcome.mode !== "research") throw new Error("expected research");
    expect(outcome.path).toBe(
      join(
        deps.researchDir,
        "2001-02-03_15-04-05_claude_latest-tauri-version.md",
      ),
    );
    expect(await readFile(outcome.path, "utf8")).toBe(report);
    expect(outcome.abstract).toBe(report.trim());
    expect(fake.calls[0]?.args).not.toContain("--json-schema");
    expect(fake.calls[0]?.options).not.toHaveProperty("timeoutMs");
  }, fake.run);
});

test("a CLI's failure reaches the agent whole", async () => {
  const said = `failed: ${"the reason at length ".repeat(100)}`.trim();
  const failing = fakeRunner(async () => ({ code: 1, stderr: said }));
  await withDeps(async (deps) => {
    for (const engine of ["claude", "codex"] as const)
      await expect(search(engine, quick, deps, undefined)).rejects.toThrow(
        said,
      );
  }, failing.run);
});

test("errors: empty query, invalid effort, CLI failure, bad JSON, empty codex message", async () => {
  const failing = fakeRunner(async () => ({ code: 1, stderr: "boom" }));
  await withDeps(async (deps) => {
    await expect(
      search("claude", { ...quick, query: " " }, deps, undefined),
    ).rejects.toThrow();
    await expect(
      search("claude", { ...quick, effort: "minimal" }, deps, undefined),
    ).rejects.toThrow();
    await expect(
      search("codex", { ...quick, effort: "max" }, deps, undefined),
    ).rejects.toThrow();
    await expect(search("claude", quick, deps, undefined)).rejects.toThrow();
    await expect(search("codex", quick, deps, undefined)).rejects.toThrow();
  }, failing.run);
  const silent = fakeRunner(async () => ({
    stdout: claudeStream("not json"),
  }));
  await withDeps(async (deps) => {
    await expect(search("claude", quick, deps, undefined)).rejects.toThrow();
    await expect(search("codex", quick, deps, undefined)).rejects.toThrow();
  }, silent.run);
  expect(() => claudeResult("nope")).toThrow();
  expect(() =>
    claudeResult(
      JSON.stringify({
        type: "result",
        is_error: true,
        subtype: "error_max_turns",
      }),
    ),
  ).toThrow("error_max_turns");
  expect(() => parseQuick(JSON.stringify({ answer: 1 }), 3)).toThrow();
});

test("helpers: args without optional flags, slug, report name, abstract", () => {
  expect(claudeArgs(quick)).not.toContain("--model");
  expect(codexArgs(research, { schema: "s", last: "l" })).not.toContain(
    "--output-schema",
  );
  expect(slugify("  What's a Tauri café?! ")).toBe("what-s-a-tauri-cafe");
  expect(slugify("???")).toBe("research");
  expect(
    reportName("x".repeat(100), "codex", new Date("2026-01-02T03:04:05Z")),
  ).toBe(`2026-01-02_03-04-05_codex_${"x".repeat(60)}.md`);
  expect(abstractOf("short")).toBe("short");
  expect(abstractOf("a".repeat(1000)).length).toBe(801);
});

/** A pi that records what the extension registers and sends. */
function fakePi() {
  const tools: any[] = [];
  const sent: { message: any; options: any }[] = [];
  const handlers = new Map<string, () => void>();
  const renderers = new Map<string, unknown>();
  const pi = {
    registerTool: (tool: any) => tools.push(tool),
    registerMessageRenderer: (type: string, renderer: unknown) =>
      renderers.set(type, renderer),
    on: (event: string, handler: () => void) => handlers.set(event, handler),
    sendMessage: (message: any, options: any) =>
      sent.push({ message, options }),
  } as unknown as ExtensionAPI;
  return { pi, tools, sent, handlers, renderers };
}

test("a search runs in the background: the tool answers at once and the outcome arrives as a message", async () => {
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  const fake = fakeRunner(async () => {
    await held;
    return { stdout: claudeStream(JSON.stringify(answer)) };
  });
  await withDeps(async (deps, dir) => {
    let seen = "";
    const { pi, tools, sent, renderers } = fakePi();
    webSearch(pi, (cwd) => {
      seen = cwd;
      return deps;
    });
    expect(tools.map((tool) => tool.name)).toEqual([
      "web_search_claude",
      "web_search_codex",
    ]);
    expect(renderers.has(RESULT_MESSAGE)).toBe(true);
    const started = await tools[0].execute(
      "call",
      { query: quick.query, max_results: 2, model: "sonnet", effort: "low" },
      undefined,
      undefined,
      { cwd: dir },
    );
    // Answered while the CLI still runs: nothing delivered yet.
    expect(started.details.outcome).toBeUndefined();
    expect(sent).toHaveLength(0);
    release();
    await Bun.sleep(0);
    for (let tries = 0; sent.length === 0 && tries < 100; tries++)
      await Bun.sleep(10);
    expect(seen).toBe(dir);
    expect(sent).toHaveLength(1);
    const { message, options } = sent[0]!;
    // It reaches the session wherever it is: into a running turn, or starting one.
    expect(options).toEqual({ triggerTurn: true, deliverAs: "steer" });
    expect(message.customType).toBe(RESULT_MESSAGE);
    expect(message.display).toBe(true);
    expect(message.details).toMatchObject({
      provider: "claude",
      mode: "quick",
      model: "sonnet",
      effort: "low",
      query: quick.query,
      steps: [{ kind: "search", text: "tauri" }],
    });
    expect(message.details.outcome.results).toHaveLength(2);
    expect(fake.calls).toHaveLength(1);
  }, fake.run);
});

test("a failed search arrives as a failure; the session's end stops a running one silently", async () => {
  const failing = fakeRunner(async () => ({ code: 1, stderr: "offline" }));
  await withDeps(async (deps, dir) => {
    const { pi, tools, sent } = fakePi();
    webSearch(pi, () => deps);
    await tools[1].execute(
      "call",
      { query: quick.query },
      undefined,
      undefined,
      {
        cwd: dir,
      },
    );
    for (let tries = 0; sent.length === 0 && tries < 100; tries++)
      await Bun.sleep(10);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.message.details.error).toBeTruthy();
    expect(sent[0]!.message.details.outcome).toBeUndefined();
  }, failing.run);
  let aborted = false;
  const endless = fakeRunner(
    (_cmd, _args, options) =>
      new Promise((_resolve, reject) => {
        const stop = () => {
          aborted = true;
          reject(new Error("Search cancelled"));
        };
        if (options.signal?.aborted) stop();
        else options.signal?.addEventListener("abort", stop);
      }),
  );
  await withDeps(async (deps, dir) => {
    const { pi, tools, sent, handlers } = fakePi();
    webSearch(pi, () => deps);
    await tools[0].execute(
      "call",
      { query: quick.query },
      undefined,
      undefined,
      {
        cwd: dir,
      },
    );
    handlers.get("session_shutdown")!();
    for (let tries = 0; !aborted && tries < 100; tries++) await Bun.sleep(10);
    await Bun.sleep(20);
    expect(aborted).toBe(true);
    expect(sent).toHaveLength(0);
  }, endless.run);
});

test("progress parsers read Claude's stream-json and Codex's --json web steps", () => {
  expect(
    claudeSteps(
      JSON.stringify({
        type: "assistant",
        message: {
          content: [
            { type: "text", text: "hi" },
            { type: "tool_use", name: "WebSearch", input: { query: "q1" } },
            { type: "tool_use", name: "WebFetch", input: { url: "https://x" } },
            { type: "tool_use", name: "StructuredOutput", input: {} },
          ],
        },
      }),
    ),
  ).toEqual([
    { kind: "search", text: "q1" },
    { kind: "fetch", text: "https://x" },
  ]);
  expect(claudeSteps(JSON.stringify({ type: "result" }))).toEqual([]);
  expect(claudeSteps("garbage")).toEqual([]);
  const codex = (action: unknown) =>
    JSON.stringify({
      type: "item.completed",
      item: { type: "web_search", action },
    });
  expect(codexSteps(codex({ type: "search", queries: ["a", "b"] }))).toEqual([
    { kind: "search", text: "a" },
    { kind: "search", text: "b" },
  ]);
  expect(codexSteps(codex({ type: "open_page", url: "https://y" }))).toEqual([
    { kind: "fetch", text: "https://y" },
  ]);
  expect(codexSteps(codex({ type: "other" }))).toEqual([]);
  expect(
    codexSteps(
      JSON.stringify({ type: "item.started", item: { type: "web_search" } }),
    ),
  ).toEqual([]);
});

test("results preserve native steps, answers and links, with additional results when expanded", () => {
  const theme = { fg: (_c: string, t: string) => t, bold: (t: string) => t };
  const details: Details = {
    provider: "claude",
    mode: "quick",
    query: "q",
    steps: [
      { kind: "search", text: "s1" },
      { kind: "fetch", text: "https://f" },
    ],
    elapsedMs: 2400,
  };
  const running = formatResult(
    details,
    { expanded: false, isPartial: true },
    theme,
  );
  expect(running).toContain("s1");
  expect(running).toContain("https://f");
  const done = formatResult(
    {
      ...details,
      elapsedMs: 8000,
      outcome: { mode: "quick", answer: "A\nB", results: answer.results },
    },
    { expanded: false, isPartial: false },
    theme,
  );
  expect(done).toContain("A\nB");
  expect(done).toContain("tauri - crates.io");
  expect(done).toContain("https://crates.io/crates/tauri");
  expect(done).toContain("Extra");
  expect(done).toContain("https://example.com");
  expect(done).not.toContain("dropped by maxResults");
  const expanded = formatResult(
    {
      ...details,
      outcome: { mode: "quick", answer: "A", results: answer.results },
    },
    { expanded: true, isPartial: false },
    theme,
  );
  expect(expanded).toContain("s1");
  expect(expanded).toContain("dropped by maxResults");
  const research = formatResult(
    {
      ...details,
      mode: "research",
      outcome: { mode: "research", path: "/r.md", abstract: "# T\n\nabs" },
    },
    { expanded: false, isPartial: false },
    theme,
  );
  expect(research).toContain("/r.md");
  expect(research).toContain("# T\n\nabs");
  expect(
    formatResult(undefined, { expanded: false, isPartial: true }, theme),
  ).toBe("");
});

test("spawnRunner feeds stdin, passes env and cwd, and stops a command only when cancelled", async () => {
  const echo = await spawnRunner(
    "sh",
    ["-c", 'cat; echo "$ZL_TEST $PWD" >&2'],
    {
      cwd: tmpdir(),
      env: { ZL_TEST: "ok" },
      stdin: "hello",
      signal: undefined,
    },
  );
  expect(echo.code).toBe(0);
  expect(echo.stdout).toBe("hello");
  expect(echo.stderr.trim().startsWith("ok ")).toBe(true);
  const base = { cwd: tmpdir(), env: {}, stdin: "" };
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 50);
  await expect(
    spawnRunner("sleep", ["5"], { ...base, signal: controller.signal }),
  ).rejects.toThrow();
});

test("a quick search asks for as many results as the agent wants", () => {
  const { pi, tools } = fakePi();
  webSearch(pi, () => {
    throw new Error("no search here");
  });
  expect(tools.length).toBeGreaterThan(0);
  for (const tool of tools)
    expect(tool.parameters.properties.max_results).not.toHaveProperty(
      "maximum",
    );
});
