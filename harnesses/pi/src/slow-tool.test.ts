import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  Type,
  createAssistantMessageEventStream,
  type AssistantMessage,
} from "@earendil-works/pi-ai";
import {
  createAgentSession,
  createExtensionRuntime,
  ModelRuntime,
  SessionManager,
  SettingsManager,
  type AgentSession,
  type ExtensionAPI,
  type ResourceLoader,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import webSearch, { type Deps } from "./web-search.ts";

function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function until(done: () => boolean) {
  for (let tries = 0; !done() && tries < 300; tries++) await Bun.sleep(10);
  expect(done()).toBe(true);
}

/**
 * A real pi session, isolated settings and an in-process model that calls `tool` once and
 * then answers. `steps` holds what each model step was given: its user messages.
 */
async function piWith(tool: ToolDefinition, args: Record<string, string>) {
  const root = await mkdtemp(join(tmpdir(), "zerolux-pi-slow-tool-"));
  const cwd = join(root, "workspace");
  const agentDir = join(root, "agent");
  await mkdir(join(cwd, ".pi"), { recursive: true });
  await mkdir(agentDir);
  await writeFile(
    join(agentDir, "settings.json"),
    JSON.stringify({
      steeringMode: "one-at-a-time",
      followUpMode: "one-at-a-time",
      compaction: { enabled: false },
      retry: { enabled: false },
      cacheWarming: "off",
    }),
  );
  const settingsManager = SettingsManager.create(cwd, agentDir, {
    projectTrusted: true, // Only this temporary fixture workspace.
  });
  const modelRuntime = await ModelRuntime.create({
    authPath: join(agentDir, "auth.json"),
    modelsPath: null,
    modelsStorePath: join(agentDir, "models-store.json"),
    refreshOnCreate: false,
    allowModelNetwork: false,
  });
  const steps: string[][] = [];
  modelRuntime.registerProvider("zerolux-slow-tool-fixture", {
    baseUrl: "https://fixture.invalid",
    api: "zerolux-slow-tool-fixture",
    apiKey: "FIXTURE_NOT_A_CREDENTIAL",
    models: [
      {
        id: "fixture",
        name: "Fixture only",
        reasoning: false,
        input: ["text"],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: 128000,
        maxTokens: 64,
      },
    ],
    streamSimple(model, context) {
      steps.push(
        context.messages.flatMap((message) =>
          message.role === "user"
            ? [
                typeof message.content === "string"
                  ? message.content
                  : message.content
                      .filter((part) => part.type === "text")
                      .map((part) => part.text)
                      .join(""),
              ]
            : [],
        ),
      );
      const first = steps.length === 1;
      const message: AssistantMessage = {
        role: "assistant",
        api: model.api,
        provider: model.provider,
        model: model.id,
        content: first
          ? [
              {
                type: "toolCall",
                id: "call-1",
                name: tool.name,
                arguments: args,
              },
            ]
          : [{ type: "text", text: "Fixture response" }],
        stopReason: first ? "toolUse" : "stop",
        timestamp: Date.now(),
        usage: {
          input: 1,
          output: 1,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 2,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
      };
      const stream = createAssistantMessageEventStream();
      queueMicrotask(() => {
        stream.push({ type: "start", partial: { ...message, content: [] } });
        stream.push({
          type: "done",
          reason: first ? "toolUse" : "stop",
          message,
        });
        stream.end();
      });
      return stream;
    },
  });
  // No extensions, personal context, credentials, sockets or model transports discovered.
  const runtime = createExtensionRuntime();
  const resourceLoader: ResourceLoader = {
    getExtensions: () => ({ extensions: [], errors: [], runtime }),
    getSkills: () => ({ skills: [], diagnostics: [] }),
    getPrompts: () => ({ prompts: [], diagnostics: [] }),
    getThemes: () => ({ themes: [], diagnostics: [] }),
    getAgentsFiles: () => ({ agentsFiles: [] }),
    getSystemPrompt: () => "Deterministic slow tool fixture.",
    getSystemPromptSource: () => undefined,
    getAppendSystemPrompt: () => [],
    getAppendSystemPromptSources: () => [],
    extendResources() {},
    async reload() {},
  };
  const { session } = await createAgentSession({
    cwd,
    agentDir,
    model: modelRuntime.getModel("zerolux-slow-tool-fixture", "fixture")!,
    modelRuntime,
    settingsManager,
    sessionManager: SessionManager.inMemory(cwd),
    resourceLoader,
    noTools: "builtin",
    customTools: [tool],
    thinkingLevel: "off",
  });
  return {
    session,
    steps,
    async close() {
      session.dispose();
      await settingsManager.flush();
      await rm(root, { recursive: true, force: true });
    },
  };
}

test("pi gives the model a message sent during a running tool only once the tool has ended", async () => {
  const started = gate();
  const release = gate();
  const slow: ToolDefinition = {
    name: "slow",
    label: "Slow",
    description: "Takes long.",
    parameters: Type.Object({}),
    async execute() {
      started.resolve();
      await release.promise;
      return {
        content: [{ type: "text", text: "Slow work done" }],
        details: undefined,
      };
    },
  };
  const pi = await piWith(slow, {});
  try {
    const running = pi.session.prompt("Run the slow tool");
    await started.promise;
    // As ZeroLux's chat extension hands pi a message: a steer of pi's own.
    await pi.session.sendUserMessage("Are you there?", { deliverAs: "steer" });
    await Bun.sleep(100);
    // Queued, not read: no model step happens while the tool runs.
    expect(pi.steps).toHaveLength(1);
    release.resolve();
    await running;
    expect(pi.steps[1]).toContain("Are you there?");
  } finally {
    release.resolve();
    await pi.close();
  }
});

test("a message sent while ZeroLux's web search runs is read and answered before the search ends", async () => {
  const searching = gate();
  const release = gate();
  const home = await mkdtemp(join(tmpdir(), "zerolux-pi-search-"));
  const deps: Deps = {
    // The CLI's search, held until the test lets it end.
    run: async (_cmd, _args, options) => {
      searching.resolve();
      await release.promise;
      const stdout = JSON.stringify({
        type: "result",
        result: JSON.stringify({ answer: "Fixture answer.", results: [] }),
      });
      options.onLine?.(stdout);
      return { code: 0, stdout, stderr: "" };
    },
    researchDir: join(home, "research"),
    codexHome: join(home, "codex"),
    now: () => new Date(),
  };
  const tools: ToolDefinition[] = [];
  let session: AgentSession | undefined;
  webSearch(
    {
      on() {},
      registerMessageRenderer() {},
      registerTool: (tool: ToolDefinition) => tools.push(tool),
      // Its result reaches the same pi session, as an extension's message does.
      sendMessage: (
        message: Parameters<AgentSession["sendCustomMessage"]>[0],
        options: Parameters<AgentSession["sendCustomMessage"]>[1],
      ) => void session!.sendCustomMessage(message, options),
    } as unknown as ExtensionAPI,
    () => deps,
  );
  const query = "zerolux fixture query";
  const pi = await piWith(
    tools.find((tool) => tool.name === "web_search_claude")!,
    { query },
  );
  session = pi.session;
  try {
    await pi.session.prompt("Search the web");
    await searching.promise;
    await pi.session.sendUserMessage("Anything yet?", { deliverAs: "steer" });
    // Read, and answered, while the search still runs.
    await until(() => pi.steps.some((step) => step.includes("Anything yet?")));
    await until(() => pi.session.isStreaming === false);
    const asked = pi.steps.findIndex((step) => step.includes("Anything yet?"));
    expect(pi.steps.some((step) => step.join("").includes(query))).toBe(false);
    // Its result arrives on its own, naming what was searched.
    release.resolve();
    await until(() =>
      pi.steps.some((step) =>
        step.some(
          (text) => text.includes(query) && text.includes("Fixture answer."),
        ),
      ),
    );
    const found = pi.steps.findIndex((step) =>
      step.some((text) => text.includes(query)),
    );
    expect(found).toBeGreaterThan(asked);
  } finally {
    release.resolve();
    await pi.close();
    await rm(home, { recursive: true, force: true });
  }
});
