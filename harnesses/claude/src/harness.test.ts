import { expect, test } from "bun:test";
import type {
<<<<<<< HEAD
=======
  PermissionUpdate,
>>>>>>> origin/main
  Query,
  SDKMessage,
  Settings,
} from "@anthropic-ai/claude-agent-sdk";
import type { HarnessChoices } from "@zerolux/bridge";
import { ClaudeHarness } from "./harness.ts";

const fastModel = {
  getSettings: { applied: { model: "claude-fable-5-2", effort: null } },
  supportedModels: [
    {
      value: "fable",
      resolvedModel: "claude-fable-5-2",
      supportsFastMode: true,
    },
  ],
};

/** A Claude Code that answers what it is given to say, and notes what it is asked to do. */
function fixture(
  says: Record<string, unknown> = {},
<<<<<<< HEAD
  options: { choices?: HarnessChoices; settings?: Settings } = {},
=======
  options: {
    choices?: HarnessChoices;
    rules?: PermissionUpdate[];
    settings?: Settings;
  } = {},
>>>>>>> origin/main
) {
  const asked: [string, ...unknown[]][] = [];
  const does =
    (name: string) =>
    async (...given: unknown[]) => {
      asked.push([name, ...given]);
    };
  const query = {
    ...Object.fromEntries(
      Object.entries(says).map(([name, said]) => [name, async () => said]),
    ),
    applyFlagSettings: does("applyFlagSettings"),
    setMaxThinkingTokens: does("setMaxThinkingTokens"),
    updateSettings: does("updateSettings"),
    toggleMcpServer: does("toggleMcpServer"),
    reconnectMcpServer: does("reconnectMcpServer"),
    stopTask: does("stopTask"),
  } as unknown as Query;
  let told = 0;
  let own: { id: string; name: string; own: true }[] = [];
  let aside: () => Promise<void> = does("aside");
  const harness = new ClaudeHarness(
    {
      query: () => query,
      folder: () => "/work",
      settings: async () => options.settings ?? {},
      version: async () => "9.9.9",
      aside: () => aside(),
      own: () => own,
      stopOwn: (id) =>
        own.some((one) => one.id === id) && (asked.push(["stopOwn", id]), true),
      changed: () => void told++,
    },
    options.choices,
<<<<<<< HEAD
=======
    options.rules,
>>>>>>> origin/main
  );
  return {
    harness,
    query,
    asked,
    told: () => told,
    /** The commands of its person's own that its runner runs. */
    runs: (commands: typeof own) => void (own = commands),
    refuseAside: () => {
      aside = async () => {
        throw new Error("off");
      };
    },
    hears: (message: Record<string, unknown>) =>
      harness.observe({
        uuid: crypto.randomUUID(),
        session_id: "native",
        ...message,
      } as unknown as SDKMessage),
  };
}

test("what a Claude Code session holds is what Claude Code itself says", async () => {
  const f = fixture(
    {
      ...fastModel,
      getContextUsage: {
        categories: [
          { name: "Messages", tokens: 61_600, kind: "used" },
          { name: "Free space", tokens: 100_000, kind: "free" },
          { name: "Autocompact buffer", tokens: 33_000, kind: "buffer" },
          { name: "MCP tools (deferred)", tokens: 9_000, kind: "deferred" },
        ],
        memoryFiles: [
          { path: "/work/CLAUDE.md", type: "Project", tokens: 3_600 },
        ],
        skills: {
          skillFrontmatter: [{ name: "release-notes", source: "project" }],
        },
        isAutoCompactEnabled: true,
      },
      mcpServerStatus: [
        { name: "zerolux", status: "connected", source: "sdk", tools: [{}] },
        {
          name: "linear",
          status: "connected",
          tools: [{}, {}],
          source: "user",
        },
        { name: "sentry", status: "needs-auth", source: "project" },
        { name: "db", status: "failed", error: "refused", source: "local" },
        { name: "slow", status: "pending", source: "user" },
        { name: "old", status: "disabled", source: "user" },
      ],
      supportedAgents: [{ name: "Explore", description: "Looks through" }],
      supportedCommands: [
        { name: "release-notes", description: "Notes from the commits" },
      ],
      initializationResult: {
        output_style: "default",
        available_output_styles: ["default", "Explanatory"],
        fast_mode_state: "off",
      },
    },
    {
      settings: {
        alwaysThinkingEnabled: false,
        hooks: {
          PostToolUse: [
            {
              matcher: "Edit",
              hooks: [{ type: "command", command: "bun x oxfmt" }],
            },
          ],
          Stop: [{ hooks: [{ type: "prompt", prompt: "Is it done?" }] }],
        },
      },
    },
  );
  const state = await f.harness.state();
  expect(state.version).toBe("9.9.9");
  // What waits outside its window fills nothing; what it keeps free for a summary is kept.
  expect(state.context).toEqual([
    { name: "Messages", tokens: 61_600, kind: "used" },
    { name: "Free space", tokens: 100_000, kind: "free" },
    { name: "Autocompact buffer", tokens: 33_000, kind: "kept" },
  ]);
  // ZeroLux's own tools are not among its servers; it signs in to none from here.
  expect(state.servers).toEqual([
    { name: "linear", status: "connected", tools: 2, can: ["switch", "again"] },
    {
      name: "sentry",
      status: "needs-auth",
      tools: 0,
      can: ["switch", "again"],
    },
    {
      name: "db",
      status: "failed",
      tools: 0,
      error: "refused",
      can: ["switch", "again"],
    },
    { name: "slow", status: "starting", tools: 0, can: ["switch", "again"] },
    { name: "old", status: "off", tools: 0, can: ["switch", "again"] },
  ]);
  expect(state.skills).toEqual([
    {
      name: "release-notes",
      about: "Notes from the commits",
      on: true,
      fixed: true,
    },
  ]);
  expect(state.agents).toEqual([{ name: "Explore", about: "Looks through" }]);
  expect(state.memory).toEqual([{ path: "/work/CLAUDE.md", tokens: 3_600 }]);
  expect(state.hooks).toEqual([
    { when: "PostToolUse Edit", command: "bun x oxfmt" },
    { when: "Stop", command: "Is it done?" },
  ]);
  expect(
    Object.fromEntries(state.ways.map((way) => [way.key, way.value])),
  ).toEqual({
    fast: false,
    thinking: false,
    style: "default",
    auto_compact: true,
  });
  expect(state.ways.find((way) => way.key === "style")?.options).toEqual({
    default: "Default",
    Explanatory: "Explanatory",
  });
  expect(state.ways.filter((way) => way.near).map((way) => way.key)).toEqual([
    "fast",
    "thinking",
  ]);
  expect(state.next).toBeNull();
  expect(state.folders).toEqual([]);
  expect(state.aside).toBe(true);
  expect(state.shell).toBe(true);
});

test("what Claude Code does not say is left out, and nothing is made up for it", async () => {
  const f = fixture({});
  const state = await f.harness.state();
  expect(state).toMatchObject({
    context: [],
    servers: [],
    skills: [],
    agents: [],
    memory: [],
    hooks: [],
    next: null,
  });
  // Older versions that do not report the thinking capability still take it.
  expect(state.ways.map((way) => way.key)).toEqual(["thinking"]);
  // Hooks it was told to run none of are not its hooks.
  const off = fixture(
    {},
    {
      settings: {
        disableAllHooks: true,
        hooks: { Stop: [{ hooks: [{ type: "command", command: "x" }] }] },
      },
    },
  );
  expect((await off.harness.state()).hooks).toEqual([]);
});

test("the active model decides what can be changed and restored before a first turn", async () => {
  const f = fixture(
    {
      ...fastModel,
      supportedModels: [
        ...fastModel.supportedModels,
        {
          value: "sonnet",
          resolvedModel: "claude-sonnet-5-6",
          supportsThinkingOff: false,
        },
      ],
      getSettings: { applied: { model: "claude-sonnet-5-6", effort: null } },
      initializationResult: { fast_mode_state: "off" },
    },
    { choices: { ways: { fast: true, thinking: false } } },
  );
  await f.harness.restore();
  expect((await f.harness.state()).ways).toEqual([]);
  await expect(
    f.harness.change({ way: "thinking", value: false }),
  ).rejects.toThrow();
  await expect(
    f.harness.change({ way: "fast", value: true }),
  ).rejects.toThrow();
  expect(f.asked).toEqual([]);
});

test("the default alias, applied id and context can each identify the model without a turn", async () => {
  const report = {
    supportedModels: [
      ...fastModel.supportedModels,
      {
        value: "default",
        resolvedModel: "claude-opus-5-6",
        supportsThinkingOff: false,
      },
    ],
    initializationResult: { fast_mode_state: "on" },
  };
  for (const says of [
    { getSettings: { applied: { model: "default" } } },
    { getSettings: { applied: { model: "claude-opus-5-6" } } },
    { getContextUsage: { model: "claude-opus-5-6" } },
  ]) {
    const f = fixture({ ...report, ...says });
    expect((await f.harness.state()).ways).toEqual([]);
    await expect(
      f.harness.change({ way: "thinking", value: false }),
    ).rejects.toThrow();
    expect(f.asked).toEqual([]);
  }
  const unknown = fixture({
    ...report,
    getSettings: { applied: { model: "custom" } },
  });
  expect((await unknown.harness.state()).ways.map((way) => way.key)).toEqual([
    "thinking",
  ]);
  await expect(
    unknown.harness.change({ way: "fast", value: true }),
  ).rejects.toThrow();
});

test("Fast holds after acceptance and restart until Claude reports a different state", async () => {
  const f = fixture({
    ...fastModel,
    initializationResult: {
      fast_mode_state: "off",
      fast_mode_disabled_reason: "sdk_opt_in_required",
    },
  });
  const fast = async () =>
    (await f.harness.state()).ways.find((way) => way.key === "fast")?.value;
  const change = { way: "fast", value: true };
  expect(
    (await f.harness.change(change)).ways.find((way) => way.key === "fast")
      ?.value,
  ).toBe(true);
  expect(await fast()).toBe(true);
  f.harness.launch();
  await f.harness.restore();
  expect(await fast()).toBe(true);
  const init = { type: "system", subtype: "init", model: "claude-fable-5-2" };
  f.hears({ ...init, fast_mode_state: "off" });
  expect(f.told()).toBe(1);
  expect(await fast()).toBe(false);
  f.hears({ ...init, fast_mode_state: "on" });
  expect(f.told()).toBe(2);
  expect(await fast()).toBe(true);
  f.hears({
    type: "result",
    subtype: "success",
    fast_mode_state: "off",
    fast_mode_disabled_reason: "free",
  });
  expect(await fast()).toBeUndefined();
  await expect(f.harness.change(change)).rejects.toThrow();
  f.hears({
    ...init,
    fast_mode_state: "off",
    fast_mode_disabled_reason: "pending",
  });
  expect(await fast()).toBe(false);
  await f.harness.change(change);
  expect(f.asked).toHaveLength(3);
  expect(await fast()).toBe(true);
  await f.harness.change({ way: "fast", value: false });
  expect(await fast()).toBe(false);
  f.query.applyFlagSettings = async () => {
    throw new Error("refused");
  };
  await expect(f.harness.change(change)).rejects.toThrow();
  expect(await fast()).toBe(false);
});

test("a fresh result during the Fast setter supersedes its acknowledgement", async () => {
  const f = fixture({
    ...fastModel,
    initializationResult: { fast_mode_state: "off" },
  });
  const report = () =>
    f.hears({ type: "result", subtype: "success", fast_mode_state: "off" });
  report();
  f.query.applyFlagSettings = async () => report();
  const changed = await f.harness.change({ way: "fast", value: true });
  expect(changed.ways.find((way) => way.key === "fast")?.value).toBe(false);
});

test("a server that fails to reconnect reports its current failure and keeps its controls", async () => {
  const server = { name: "broken", status: "failed", error: "earlier" };
  const f = fixture({ mcpServerStatus: [server] });
  const closed = new Error("Connection closed");
  f.query.reconnectMcpServer = async () => {
    server.error = "new failure";
    throw closed;
  };
  const change = { server: "broken", to: "again" };
  expect((await f.harness.state()).servers[0]?.error).toBe("earlier");
  const response = await f.harness.change(change);
  expect(response.servers).toEqual([
    {
      name: "broken",
      status: "failed",
      error: "new failure",
      tools: 0,
      can: ["switch", "again"],
    },
  ]);
  expect((await f.harness.state()).servers).toEqual(response.servers);
  // Sometimes the reconnect call itself is the only source of the reason.
  server.error = "";
  f.query.reconnectMcpServer = async () => {
    throw closed;
  };
  expect((await f.harness.change(change)).servers[0]?.error).toBe(
    closed.message,
  );
  expect((await f.harness.state()).servers[0]?.error).toBe(closed.message);
  await expect(f.harness.change({ server: "other", to: "again" })).rejects.toBe(
    closed,
  );
  server.status = "connected";
  expect((await f.harness.state()).servers[0]?.error).toBeUndefined();
  await expect(f.harness.change(change)).rejects.toBe(closed);
});

test("a model can block Fast on startup even where it supports it", async () => {
  const f = fixture({
    ...fastModel,
    initializationResult: {
      fast_mode_state: "off",
      fast_mode_disabled_reason: "disabled_by_env",
    },
  });
  expect((await f.harness.state()).ways.map((way) => way.key)).toEqual([
    "thinking",
  ]);
  await expect(
    f.harness.change({ way: "fast", value: true }),
  ).rejects.toThrow();
  expect(f.asked).toEqual([]);
});

test("a change is taken by the Claude Code that runs, each by its own control", async () => {
  const f = fixture({
    ...fastModel,
    initializationResult: {
      output_style: "default",
      available_output_styles: ["default", "Explanatory"],
      fast_mode_state: "off",
    },
  });
  const ways = async (change: unknown) =>
    Object.fromEntries(
      (await f.harness.change(change)).ways.map((way) => [way.key, way.value]),
    );
  expect((await ways({ way: "fast", value: true })).fast).toBe(true);
  expect((await ways({ way: "thinking", value: false })).thinking).toBe(false);
  expect((await ways({ way: "thinking", value: true })).thinking).toBe(true);
  expect((await ways({ way: "style", value: "Explanatory" })).style).toBe(
    "Explanatory",
  );
  await f.harness.change({ way: "auto_compact", value: false });
  await f.harness.change({ server: "linear", to: "off" });
  await f.harness.change({ server: "linear", to: "on" });
  await f.harness.change({ server: "db", to: "again" });
  await f.harness.change({ stop: "task-1" });
  // A command of its person's own is listed with them, and ended by its runner.
  f.runs([{ id: "own:1", name: "bun test", own: true }]);
  expect((await f.harness.state()).beside).toContainEqual({
    id: "own:1",
    name: "bun test",
    own: true,
  });
  await f.harness.change({ stop: "own:1" });
  await f.harness.change({ aside: true });
  expect(f.asked).toEqual([
    ["applyFlagSettings", { fastMode: true }],
    ["setMaxThinkingTokens", 0],
    ["setMaxThinkingTokens", null],
    ["applyFlagSettings", { outputStyle: "Explanatory" }],
    ["applyFlagSettings", { autoCompactEnabled: false }],
    ["toggleMcpServer", "linear", false],
    ["toggleMcpServer", "linear", true],
    ["reconnectMcpServer", "db"],
    ["stopTask", "task-1"],
    ["stopOwn", "own:1"],
    ["aside"],
  ]);
  // What Claude Code does not offer is refused, and asks nothing of it.
  for (const change of [
    { server: "sentry", to: "sign-in" },
    { skill: "release-notes", on: false },
    { way: "style", value: "Unknown" },
    { way: "steering", value: "all" },
    { branch: { at: 1, to: 2 } },
    { way: "fast" },
  ])
    await expect(f.harness.change(change)).rejects.toThrow();
  expect(f.asked).toHaveLength(11);
});

test("a folder added while it runs is its from the next Claude Code it starts", async () => {
  const f = fixture({}, { choices: { folders: ["/shared"] } });
  expect(f.harness.launch()).toEqual({
    promptSuggestions: true,
    additionalDirectories: ["/shared"],
  });
  const state = await f.harness.change({ folder: "/other" });
  expect(state.folders).toEqual(["/shared"]);
  expect(state.later).toEqual([{ folder: "/other" }]);
  // The same folder again is the same folder.
  expect((await f.harness.change({ folder: "/other" })).later).toHaveLength(1);
  expect(f.harness.launch().additionalDirectories).toEqual([
    "/shared",
    "/other",
  ]);
  const started = await f.harness.state();
  expect(started.folders).toEqual(["/shared", "/other"]);
  expect(started.later).toBeUndefined();
});

test("the output style belongs only to this session, including after relaunch", async () => {
  const f = fixture({
    initializationResult: {
      output_style: "default",
      available_output_styles: ["default", "Explanatory"],
    },
  });
  await f.harness.change({ way: "style", value: "Explanatory" });
  f.harness.launch();
  await f.harness.restore();
  expect(f.asked).toEqual([
    ["applyFlagSettings", { outputStyle: "Explanatory" }],
    ["applyFlagSettings", { outputStyle: "Explanatory" }],
  ]);
});

test("what its person chose is given again to each Claude Code it starts", async () => {
  const f = fixture(
    {
      ...fastModel,
      initializationResult: {
        fast_mode_state: "off",
        output_style: "default",
        available_output_styles: ["default", "Explanatory"],
      },
    },
    {
      choices: {
        ways: { fast: true, thinking: false, style: "Explanatory" },
        servers: { sentry: false },
      },
    },
  );
  await f.harness.restore();
  expect(f.asked).toEqual([
    ["applyFlagSettings", { fastMode: true }],
    ["setMaxThinkingTokens", 0],
    ["applyFlagSettings", { outputStyle: "Explanatory" }],
    ["toggleMcpServer", "sentry", false],
  ]);
  // What is chosen while it runs is given to the next one too.
  await f.harness.change({ way: "auto_compact", value: false });
  await f.harness.change({ server: "sentry", to: "on" });
  f.asked.length = 0;
  await f.harness.restore();
  expect(f.asked).toEqual([
    ["applyFlagSettings", { fastMode: true }],
    ["setMaxThinkingTokens", 0],
    ["applyFlagSettings", { outputStyle: "Explanatory" }],
    ["applyFlagSettings", { autoCompactEnabled: false }],
  ]);
});

<<<<<<< HEAD
=======
test("what was allowed for the session holds in the Claude Code it starts next", async () => {
  const session = { behavior: "allow", destination: "session" } as const;
  const tests: PermissionUpdate = {
    type: "addRules",
    rules: [{ toolName: "Bash", ruleContent: "bun test:*" }],
    ...session,
  };
  const f = fixture({});
  await f.harness.restore();
  expect(f.asked).toEqual([]);
  f.harness.allow([tests]);
  f.harness.allow([
    tests,
    { type: "addRules", rules: [{ toolName: "WebFetch" }], ...session },
    {
      type: "addDirectories",
      directories: ["/other"],
      destination: "session",
    },
  ]);
  expect(f.harness.rules).toHaveLength(3);
  const next = fixture({}, { rules: [...f.harness.rules] });
  await next.harness.restore();
  expect(next.asked).toEqual([
    [
      "applyFlagSettings",
      {
        permissions: {
          allow: ["Bash(bun test:*)", "WebFetch"],
          additionalDirectories: ["/other"],
        },
      },
    ],
  ]);
  expect(next.harness.rules).toEqual(f.harness.rules);
});

>>>>>>> origin/main
test("what changes by itself is told: its next words, what goes on beside, its servers", async () => {
  const f = fixture({});
  f.hears({ type: "prompt_suggestion", suggestion: "Run the tests" });
  expect(f.told()).toBe(1);
  expect((await f.harness.state()).next).toBe("Run the tests");
  // A new turn: what it thought came next was for the one before.
  f.hears({
    type: "system",
    subtype: "session_state_changed",
    state: "running",
  });
  expect((await f.harness.state()).next).toBeNull();
  f.hears({
    type: "system",
    subtype: "background_tasks_changed",
    tasks: [
      { task_id: "b1", task_type: "local_bash", description: "bun test" },
      { task_id: "a1", task_type: "local_agent", description: "Explore" },
      {
        task_id: "w1",
        task_type: "local_bash",
        description: "watcher",
        ambient: true,
      },
    ],
  });
  expect(f.told()).toBe(2);
  // Its subagents have their own place, and what only watches is not work.
  expect((await f.harness.state()).beside).toEqual([
    { id: "b1", name: "bun test" },
  ]);
  const init = (status: string) =>
    f.hears({
      type: "system",
      subtype: "init",
      claude_code_version: "2.4.71",
      output_style: "default",
      mcp_servers: [{ name: "linear", status }],
      skills: ["release-notes"],
    });
  // The first it says is how it is; the same again tells nothing new.
  init("connected");
  init("connected");
  expect(f.told()).toBe(2);
  init("failed");
  expect(f.told()).toBe(3);
  f.hears({ type: "system", subtype: "commands_changed", commands: [] });
  expect(f.told()).toBe(4);
  const state = await f.harness.state();
  expect(state.version).toBe("2.4.71");
  expect(state.skills.map((skill) => skill.name)).toEqual(["release-notes"]);
});

test("a Claude Code that lets nothing go on beside it says so after refusing", async () => {
  const f = fixture({});
  f.refuseAside();
  await expect(f.harness.change({ aside: true })).rejects.toThrow();
  expect((await f.harness.state()).aside).toBe(false);
});

test("a change answers with what holds after it, not with a reading asked for before", async () => {
  let held: (() => void) | undefined;
  let off = false;
  const query = {
    // As it was when asked, however late the answer leaves.
    mcpServerStatus: async () => {
      const said = [{ name: "linear", status: off ? "disabled" : "connected" }];
      if (!off) await new Promise<void>((resolve) => (held = resolve));
      return said;
    },
    toggleMcpServer: async () => {
      off = true;
    },
  } as unknown as Query;
  const harness = new ClaudeHarness({
    query: () => query,
    folder: () => "/work",
    settings: async () => ({}),
    version: async () => "",
    aside: async () => {},
    own: () => [],
    stopOwn: () => false,
    changed: () => {},
  });
  const before = harness.state();
  const after = harness.change({ server: "linear", to: "off" });
  await new Promise((resolve) => setTimeout(resolve, 20));
  held?.();
  expect((await before).servers[0]?.status).toBe("connected");
  expect((await after).servers[0]?.status).toBe("off");
});

test("a Claude Code that is not running is asked nothing", async () => {
  const harness = new ClaudeHarness({
    query: () => undefined,
    folder: () => "/work",
    settings: async () => ({}),
    version: async () => "",
    aside: async () => {},
    own: () => [],
    stopOwn: () => false,
    changed: () => {},
  });
  await expect(harness.state()).rejects.toThrow();
  await expect(harness.change({ way: "fast", value: true })).rejects.toThrow();
});
