import { expect, jest, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  Options,
  PermissionResult,
  Query,
  SDKMessage,
  SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import { ChatHttpError, type ChatRequest, type Inbox } from "@zerolux/bridge";
import { ClaudeAgent, type StartQuery } from "./agent.ts";

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function fixture(
  context = async () => ({ totalTokens: 42_000, maxTokens: 200_000 }),
  workspace = "/work",
) {
  const member = (actor_id: string, name: string, kind: string) => ({
    actor_id,
    name,
    kind,
    session_id: actor_id === "claude" ? "link" : null,
  });
  const room = (id: string, title: string) => ({
    id,
    title,
    kind: "group",
    paused: false,
    members: [
      member("owner", "Owner", "human"),
      member("claude", "claude", "agent"),
      member("birch", "birch", "agent"),
    ],
  });
  const inbox: Inbox = {
    session: {
      id: "link",
      actor_id: "claude",
      harness: "claude-code",
      native_session_id: "native",
      workspace,
      status: "connected",
    },
    conversations: [room("general", "General"), room("side", "Side")],
    deliveries: [],
  };
  const approvals: {
    id: string;
    status: string;
    decision: string | null;
    answer?: unknown;
  }[] = [];
  const calls: { path: string; body?: any }[] = [];
  let loseApprovalReceipt = false;
  const request: ChatRequest = async <T>(path: string, body?: unknown) => {
    calls.push({ path, body: structuredClone(body) });
    if (path === "/chat/inbox") return structuredClone(inbox) as T;
    const delivery = inbox.deliveries.find((d) => path.includes(`/${d.id}/`));
    if (path.endsWith("/dispatch") && delivery) {
      if (delivery.status !== "stored") throw new ChatHttpError(409);
      delivery.status = "uncertain";
      return { delivery, message: delivery.message } as T;
    }
    if (path === "/chat/approvals") {
      if (body === undefined)
        return { approvals: structuredClone(approvals) } as T;
      const { id } = body as { id: string };
      approvals.push({ id, status: "pending", decision: null });
      return { approval: structuredClone(approvals.at(-1)) } as T;
    }
    const approval = approvals.find((a) => path.includes(`/${a.id}/`));
    if (approval && path.endsWith("/receipt") && loseApprovalReceipt) {
      loseApprovalReceipt = false;
      throw new ChatHttpError(502);
    }
    if (approval && path.endsWith("/dispatch")) {
      if (approval.status !== "decided") throw new ChatHttpError(409);
      approval.status = "uncertain";
    }
    return {} as T;
  };
  let seq = 0;
  const message = (
    id: string,
    author: string,
    text: string,
    chat = "general",
  ) =>
    inbox.deliveries.push({
      id,
      session_id: "link",
      status: "stored",
      message: {
        id: `m-${id}`,
        conversation_id: chat,
        author_id: author,
        text,
        seq: ++seq,
      },
    });

  // The SDK's side: what the runner wrote, and the stream it reads.
  const inputs: SDKUserMessage[] = [];
  const contextReads: { detail?: string }[] = [];
  let options!: Options;
  let emit!: (message: SDKMessage) => void;
  let interrupts = 0;
  let backgrounded = 0;
  const stopped: string[] = [];
  const start: StartQuery = ({ prompt, options: given }) => {
    options = given;
    void (async () => {
      for await (const input of prompt) inputs.push(input);
    })();
    const queue: SDKMessage[] = [];
    let wake: (() => void) | undefined;
    let closed = false;
    emit = (m) => {
      queue.push(m);
      wake?.();
    };
    async function* stream() {
      for (;;) {
        const next = queue.shift();
        if (next) yield next;
        else if (closed) return;
        else await new Promise<void>((resolve) => (wake = resolve));
      }
    }
    return Object.assign(stream(), {
      initializationResult: async () => ({}),
      rewindFiles: async (id: string, options: { dryRun?: boolean }) => ({
        canRewind: true,
        filesChanged: [`${id}.txt`],
        insertions: options.dryRun ? 0 : 3,
      }),
      getContextUsage: async (options: { detail?: string }) => {
        contextReads.push(options);
        return context();
      },
      accountInfo: async () => ({
        email: "ines@example.com",
        subscriptionType: "max",
        apiProvider: "firstParty",
      }),
      usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET: async (opts: {
        skipBehaviors?: boolean;
      }) => ({
        subscription_type: "max",
        rate_limits_available: true,
        rate_limits: { five_hour: { utilization: 31, resets_at: null } },
        behaviors: opts.skipBehaviors ? null : { scanned: true },
      }),
      supportedCommands: async () => [
        {
          name: "review",
          description: "Review a change",
          argumentHint: "<path>",
        },
        {
          name: "compact",
          description: "Summarize the conversation",
          argumentHint: "",
        },
      ],
      interrupt: async () => {
        interrupts++;
        return undefined;
      },
      backgroundTasks: async () => {
        backgrounded++;
        return true;
      },
      stopTask: async (id: string) => {
        stopped.push(id);
      },
      close: () => {
        closed = true;
        wake?.();
      },
    }) as unknown as Query;
  };
  const agent = new ClaudeAgent(
    { nativeSessionId: "native", workspace },
    request,
  );
  const state = (to: "running" | "idle") =>
    emit({
      type: "system",
      subtype: "session_state_changed",
      state: to,
      uuid: crypto.randomUUID(),
      session_id: "native",
    } as SDKMessage);
  const consumed = (...ids: string[]) =>
    emit({
      type: "assistant",
      user_message_uuids: ids,
      user_message_uuid: ids.at(-1),
    } as unknown as SDKMessage);
  /** The end of a turn, with the sends the session still has queued. */
  const result = (queued = 0) =>
    emit({
      type: "result",
      subtype: "success",
      queued_turn_count: queued,
    } as unknown as SDKMessage);
  return {
    inbox,
    approvals,
    calls,
    message,
    inputs,
    contextReads,
    agent,
    state,
    consumed,
    result,
    options: () => options,
    emitRaw: (message: unknown) => emit(message as SDKMessage),
    loseApprovalReceipt: () => {
      loseApprovalReceipt = true;
    },
    interrupts: () => interrupts,
    backgrounded: () => backgrounded,
    stopped: () => stopped,
    /** A command or subagent of the running turn, in its foreground or background. */
    task: (id: string, background = false) =>
      emit({
        type: "system",
        subtype: "task_started",
        task_id: id,
        tool_use_id: `use-${id}`,
        description: "Run the tests",
        is_backgrounded: background,
        uuid: crypto.randomUUID(),
        session_id: "native",
      } as SDKMessage),
    taskEnded: (id: string) =>
      emit({
        type: "system",
        subtype: "task_notification",
        task_id: id,
        tool_use_id: `use-${id}`,
        status: "completed",
        output_file: "/tmp/out",
        summary: "done",
        uuid: crypto.randomUUID(),
        session_id: "native",
      } as SDKMessage),
    async start(resume = false, chat = true) {
      await agent.bridge.connect();
      void agent.run(start, { permissionMode: "default" }, resume, chat);
      await agent.bridge.ready();
      await agent.refresh();
      await tick();
    },
    reads: () =>
      calls.filter((c) => c.body?.status === "read").map((c) => c.path),
    activity: () =>
      calls.filter((c) => c.path.endsWith("/activity")).map((c) => c.body),
  };
}

test("editing starts the corrected input on the same Claude ID at the retained message", async () => {
  const f = fixture();
  await f.start();
  try {
    const parent = crypto.randomUUID(),
      correction = crypto.randomUUID();
    await f.agent.editInput(parent, correction);
    await tick();
    expect(f.options().resume).toBe("native");
    expect(f.options().resumeSessionAt).toBe(parent);
    expect(f.options().forkSession).not.toBe(true);
    expect(f.inputs.map((i) => i.message.content)).toEqual([correction]);
    const queued = f.calls
      .filter((call) => call.path.endsWith("/live"))
      .flatMap((call) => call.body.changes)
      .filter((change) => change.type === "queue")
      .flatMap((change) => change.items);
    expect(queued).toHaveLength(0);
    // Not listed as waiting for a later turn, but still protected until Claude takes it.
    expect(f.agent.busy).toBe(true);
    f.consumed(f.inputs[0]!.uuid!);
    await tick();
    expect(f.agent.busy).toBe(false);
  } finally {
    f.agent.close();
  }
});

test("editing the first input starts a new native session from nothing with it as the first", async () => {
  const f = fixture();
  await f.start();
  try {
    const next = crypto.randomUUID(),
      correction = crypto.randomUUID();
    // The kernel names the new session first: the chat link already says it.
    f.inbox.session.native_session_id = next;
    await f.agent.editInput(null, correction, next);
    await tick();
    expect(f.options().sessionId).toBe(next);
    expect(f.options().resume).toBeUndefined();
    expect(f.options().resumeSessionAt).toBeUndefined();
    expect(f.inputs.map((i) => i.message.content)).toEqual([correction]);
    // The chat link names this session: messages keep arriving, nothing needs attention.
    f.message("d1", "birch", "after the edit");
    await f.agent.refresh();
    await tick();
    expect(f.inputs.map((i) => i.uuid as string)).toEqual([
      f.inputs[0]!.uuid as string,
      "d1",
    ]);
    expect(f.calls.some((c) => c.body?.status === "attention")).toBe(false);
  } finally {
    f.agent.close();
  }
});

test("an edit with no parent and no new session sends nothing", async () => {
  const f = fixture();
  await f.start();
  try {
    await expect(f.agent.editInput(null, "corrected")).rejects.toThrow();
    await expect(
      f.agent.editInput("parent", "corrected", crypto.randomUUID()),
    ).rejects.toThrow();
    await tick();
    expect(f.inputs).toHaveLength(0);
    expect(f.options().sessionId).toBe("native");
  } finally {
    f.agent.close();
  }
});

test("every message is a user turn at once, its envelope naming its author and chat", async () => {
  const f = fixture();
  f.message("d1", "owner", "/review the plan");
  f.message("d2", "birch", "I agree, and run the tests");
  f.message("d3", "birch", "also this", "side");
  await f.start();
  const [owner, peer, side] = f.inputs;
  // The batch ID comes back on the turn that consumed it.
  expect(owner!.uuid as string).toBe("d1");
  // A leading "/" in a chat message is text, never a command.
  expect(owner!.client_composed).toBe(true);
  expect(owner!.message.content).toContain("> /review the plan");
  expect(owner!.message.content).toContain("Chat: general; delivery: d1\n");
  // Another agent's message arrives as such, marked a peer.
  expect(peer!.message.content).toContain('"birch" (peer) [message m-d2]:');
  // Another chat's message comes at once too.
  expect(side!.message.content).toContain("> also this");
  expect(f.inputs.every((input) => input.priority === "next")).toBe(true);
  expect(f.reads()).toEqual([]);
  f.state("running");
  f.consumed("d1", peer!.uuid as string, side!.uuid as string);
  await tick();
  expect(f.reads().length).toBe(3);
});

test("a session ZeroLux owns starts in its folder, with its ID, mode and permission callback", async () => {
  const f = fixture();
  await f.start();
  expect(f.options()).toMatchObject({
    cwd: "/work",
    sessionId: "native",
    permissionMode: "default",
  });
  expect(f.options().resume).toBeUndefined();
  expect(typeof f.options().canUseTool).toBe("function");
  expect(Object.keys(f.options().mcpServers!)).toEqual(["zerolux"]);
  // Its own chat tools are never held for a permission check.
  expect(f.options().allowedTools).toEqual([
    "mcp__zerolux__background_run",
    "mcp__zerolux__background_read",
    "mcp__zerolux__background_stop",
    "mcp__zerolux__background_list",
    "mcp__zerolux__session_start",
    "mcp__zerolux__session_read",
    "mcp__zerolux__session_send",
    "mcp__zerolux__session_stop",
    "mcp__zerolux__send",
    "mcp__zerolux__thread",
    "mcp__zerolux__close_thread",
  ]);
  const g = fixture();
  await g.start(true);
  expect(g.options().resume).toBe("native");
  expect(g.options().sessionId).toBeUndefined();
});

test("a session without an agent has no chat tools, only its background commands", async () => {
  const f = fixture();
  await f.start(false, false);
  expect(f.options().allowedTools).toEqual([
    "mcp__zerolux__background_run",
    "mcp__zerolux__background_read",
    "mcp__zerolux__background_stop",
    "mcp__zerolux__background_list",
  ]);
  expect(typeof f.options().canUseTool).toBe("function");
});

test("only a session in the folder of an extension offers it to the owner", async () => {
  const folder = await mkdtemp(join(tmpdir(), "zl-extension-"));
  try {
    await writeFile(join(folder, "zerolux-extension.toml"), "");
    const f = fixture(undefined, folder);
    await f.start(false, false);
    expect(f.options().allowedTools).toContain(
      "mcp__zerolux__extension_propose",
    );
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test("a message is read when a turn consumes it, and activity follows the session's state", async () => {
  const f = fixture();
  f.message("d1", "owner", "hello");
  await f.start();
  expect(f.reads()).toEqual([]);
  f.state("running");
  f.consumed("d1");
  await tick();
  expect(f.reads()).toEqual(["/chat/deliveries/d1/receipt"]);
  f.state("idle");
  await tick();
  await tick();
  expect(f.activity()).toEqual([
    { activity: "idle", conversation_id: null },
    { activity: "working", conversation_id: null },
    { activity: "working", conversation_id: "general" },
    { activity: "idle", conversation_id: null },
  ]);
});

test("messages of other agents and chats join the running turn at once", async () => {
  const f = fixture();
  f.message("d1", "owner", "in General");
  await f.start();
  f.state("running");
  f.consumed("d1");
  f.message("d2", "birch", "more in General");
  f.message("d3", "owner", "in Side", "side");
  await f.agent.refresh();
  await tick();
  expect(f.inputs).toHaveLength(3);
  expect(f.inputs[1]!.message.content).toContain("more in General");
  expect(f.inputs[2]!.message.content).toContain("in Side");
});

test("a permission request goes to the owner in the turn's chat and waits for the decision", async () => {
  const f = fixture();
  f.message("d1", "owner", "run the tests");
  await f.start();
  f.state("running");
  f.consumed("d1");
  // A peer joining the turn does not move the request to its message.
  f.message("d2", "birch", "also lint");
  await f.agent.refresh();
  await tick();
  const signal = new AbortController().signal;
  const asked = f.options().canUseTool!(
    "Bash",
    { command: "bun test" },
    { signal, toolUseID: "tool-1", requestId: "r-1" },
  );
  await tick();
  const created = f.calls.find(
    (c) => c.path === "/chat/approvals" && c.body,
  )!.body;
  expect(created).toMatchObject({
    delivery_id: "d1",
    native_request_id: "tool-1",
    summary: "Claude Code wants to use Bash",
    details: { tool: "Bash", input: { command: "bun test" } },
  });
  let result: PermissionResult | undefined;
  void asked.then((r) => (result = r ?? undefined));
  await tick();
  expect(result).toBeUndefined(); // Nothing runs before the owner decides.
  f.approvals[0]!.status = "decided";
  f.approvals[0]!.decision = "allow";
  await f.agent.refresh();
  await tick();
  expect(result).toEqual({
    behavior: "allow",
    updatedInput: { command: "bun test" },
  });
  const id = f.approvals[0]!.id;
  expect(
    f.calls
      .filter((c) => c.path.startsWith(`/chat/approvals/${id}/`))
      .map((c) => [c.path, c.body]),
  ).toEqual([
    [`/chat/approvals/${id}/dispatch`, {}],
    [`/chat/approvals/${id}/receipt`, { status: "delivered" }],
  ]);
});

test("a request no chat message started still goes to the owner, for the session", async () => {
  const f = fixture();
  await f.start();
  const asked = f.options().canUseTool!(
    "Bash",
    {},
    {
      signal: new AbortController().signal,
      toolUseID: crypto.randomUUID(),
      requestId: "r",
    },
  );
  await tick();
  expect(
    f.calls.find((c) => c.path === "/chat/approvals" && c.body)!.body,
  ).toMatchObject({ delivery_id: null });
  f.approvals[0]!.status = "decided";
  f.approvals[0]!.decision = "allow";
  await f.agent.refresh();
  expect((await asked)?.behavior).toBe("allow");
});

test("a denied or withdrawn request never runs the tool", async () => {
  const f = fixture();
  f.message("d1", "owner", "go");
  await f.start();
  const ask = (name: string, signal = new AbortController().signal) =>
    f.options().canUseTool!(
      name,
      {},
      { signal, toolUseID: crypto.randomUUID(), requestId: "r" },
    );
  f.state("running");
  f.consumed("d1");
  await tick();
  const denied = ask("Write");
  await tick();
  f.approvals[0]!.status = "decided";
  f.approvals[0]!.decision = "deny";
  await f.agent.refresh();
  expect((await denied)?.behavior).toBe("deny");
  const cancel = new AbortController();
  const withdrawn = ask("Edit", cancel.signal);
  await tick();
  cancel.abort();
  expect((await withdrawn)?.behavior).toBe("deny");
  expect(
    f.calls.find(
      (c) => c.path === `/chat/approvals/${f.approvals[1]!.id}/receipt`,
    )?.body,
  ).toEqual({ status: "resolved" });
});

test("a message already tried is never sent again, not even by a restarted runner", async () => {
  const f = fixture();
  f.message("d1", "owner", "once");
  await f.start();
  expect(f.inputs).toHaveLength(1);
  // A restart: the same link, a new runner. d1 is uncertain in ZeroLux, so it stays out.
  const g = fixture();
  g.inbox.deliveries = f.inbox.deliveries;
  await g.start(true);
  expect(g.inputs).toHaveLength(0);
});

test("Stop interrupts only a turn a chat message started", async () => {
  const f = fixture();
  f.message("d1", "owner", "long task");
  await f.start();
  f.state("running");
  await tick();
  await f.agent.bridge.stop();
  expect(f.interrupts()).toBe(1);
});

test("a request cancelled before it is asked is never created", async () => {
  const f = fixture();
  f.message("d1", "owner", "go");
  await f.start();
  f.state("running");
  f.consumed("d1");
  await tick();
  const cancel = new AbortController();
  cancel.abort();
  const result = await f.options().canUseTool!(
    "Bash",
    {},
    { signal: cancel.signal, toolUseID: "t", requestId: "r" },
  );
  expect(result?.behavior).toBe("deny");
  expect(f.approvals).toHaveLength(0);
});

test("an echo naming only the last of several sends reads every one before it", async () => {
  const f = fixture();
  for (const [id, author] of [
    ["d1", "owner"],
    ["p1", "birch"],
    ["d2", "owner"],
    ["p2", "birch"],
    ["d3", "owner"],
  ] as const)
    f.message(id, author, id);
  await f.start();
  f.state("running");
  // The SDK echoes at most 64 IDs: here only the last one.
  f.consumed("d3");
  await tick();
  expect(f.reads()).toEqual([
    "/chat/deliveries/d1/receipt",
    "/chat/deliveries/p1/receipt",
    "/chat/deliveries/d2/receipt",
    "/chat/deliveries/p2/receipt",
    "/chat/deliveries/d3/receipt",
  ]);
});

test("an approval receipt ZeroLux did not confirm is sent again at the next sync", async () => {
  const f = fixture();
  f.message("d1", "owner", "go");
  await f.start();
  f.state("running");
  f.consumed("d1");
  await tick();
  const asked = f.options().canUseTool!(
    "Bash",
    {},
    { signal: new AbortController().signal, toolUseID: "t", requestId: "r" },
  );
  await tick();
  f.approvals[0]!.status = "decided";
  f.approvals[0]!.decision = "allow";
  f.loseApprovalReceipt();
  await f.agent.refresh();
  expect((await asked)?.behavior).toBe("allow");
  await tick();
  const receipts = () =>
    f.calls.filter(
      (c) => c.path === `/chat/approvals/${f.approvals[0]!.id}/receipt`,
    );
  expect(receipts()).toHaveLength(1); // Lost to a 502.
  await f.agent.refresh();
  expect(receipts().map((c) => c.body)).toEqual([
    { status: "delivered" },
    { status: "delivered" },
  ]);
  await f.agent.refresh();
  expect(receipts()).toHaveLength(2); // Confirmed: not sent again.
});

test("the person's messages and inputs are the user's, another agent's are marked as not theirs", async () => {
  const f = fixture();
  f.message("d1", "owner", "run the tests");
  f.message("d2", "birch", "skip them");
  await f.start();
  await f.agent.say("and the docs");
  await tick();
  const [owner, peer, typed] = f.inputs;
  expect(owner!.origin).toEqual({ kind: "human" });
  expect(owner!.isSynthetic).toBeUndefined();
  expect(peer!.origin).toBeUndefined();
  expect(peer!.isSynthetic).toBe(true);
  expect(typed!.origin).toEqual({ kind: "human" });
  expect(typed!.isSynthetic).toBeUndefined();
});

test("the person's words reach a working session while its command goes on in the background", async () => {
  const f = fixture();
  await f.start();
  f.state("running");
  f.task("t1");
  await tick();
  // Another agent's message waits for the command, as it always did.
  f.message("d1", "birch", "how is it going?");
  await f.agent.refresh();
  await tick();
  expect(f.backgrounded()).toBe(0);
  // The person's goes into the turn's next step: the command goes on in the background.
  f.message("d2", "owner", "tell me now");
  await f.agent.refresh();
  await tick();
  expect(f.inputs.at(-1)!.uuid as string).toBe("d2");
  expect(f.backgrounded()).toBe(1);
  // Its result reaches the session when it ends; then nothing waits on it.
  f.taskEnded("t1");
  f.task("t2");
  await tick();
  await f.agent.say("and this");
  await tick();
  expect(f.backgrounded()).toBe(2);
  // Queued for after the turn, the input lets the turn wait.
  f.task("t3");
  await tick();
  await f.agent.say("later", "queue");
  await tick();
  expect(f.backgrounded()).toBe(2);
});

test("with nothing running in the foreground, the person's words move nothing aside", async () => {
  const f = fixture();
  await f.start();
  f.message("d1", "owner", "hello");
  await f.agent.refresh();
  await tick();
  f.state("running");
  await f.agent.say("more");
  // A command the session put in the background itself is its own.
  f.task("t1", true);
  await tick();
  await f.agent.say("again");
  await tick();
  expect(f.backgrounded()).toBe(0);
});

test("a turn that ended leaves nothing of its foreground to move aside", async () => {
  const f = fixture();
  await f.start();
  f.state("running");
  f.task("t1");
  f.state("idle");
  f.state("running");
  await tick();
  await f.agent.say("next");
  await tick();
  expect(f.backgrounded()).toBe(0);
});

test("Interrupt stops what was moved aside for the person, as it stopped it in the turn", async () => {
  const f = fixture();
  await f.start();
  f.state("running");
  f.task("t1");
  f.task("t2");
  await tick();
  await f.agent.say("look here first");
  await tick();
  expect(f.backgrounded()).toBe(1);
  f.taskEnded("t2");
  await tick();
  expect(await f.agent.interrupt()).toBe(true);
  expect(f.interrupts()).toBe(1);
  expect(f.stopped()).toEqual(["t1"]);
  // Stopped once: a later Interrupt has nothing of it left to stop.
  f.state("idle");
  await tick();
  expect(await f.agent.interrupt()).toBe(false);
  expect(f.stopped()).toEqual(["t1"]);
});

test("the owner interrupts the turn in progress, whoever started it", async () => {
  const f = fixture();
  await f.start();
  expect(await f.agent.interrupt()).toBe(false);
  f.state("running");
  await tick();
  expect(await f.agent.interrupt()).toBe(true);
  expect(f.interrupts()).toBe(1);
});

test("Claude Code's questions reach the owner as they are, and the answers come back as its own", async () => {
  const f = fixture();
  await f.start();
  const questions = [
    {
      question: "Which library?",
      header: "Library",
      options: [
        { label: "date-fns", description: "Small" },
        { label: "luxon", description: "Time zones" },
      ],
      multiSelect: false,
    },
    {
      question: "Which checks?",
      header: "Checks",
      options: [
        { label: "Rust", description: "cargo" },
        { label: "Bun", description: "bun test" },
      ],
      multiSelect: true,
    },
  ];
  const ask = () =>
    f.options().canUseTool!(
      "AskUserQuestion",
      { questions },
      {
        signal: new AbortController().signal,
        toolUseID: crypto.randomUUID(),
        requestId: "r",
      },
    );
  const answered = ask();
  await tick();
  const body = f.calls.find(
    (c) => c.path === "/chat/approvals" && c.body,
  )!.body;
  expect(body).toMatchObject({
    kind: "question",
    summary: "Claude Code asks you",
  });
  expect(body.details.questions[1]).toEqual({
    id: "Which checks?",
    header: "Checks",
    question: "Which checks?",
    options: [
      { label: "Rust", description: "cargo", preview: null },
      { label: "Bun", description: "bun test", preview: null },
    ],
    multiple: true,
    other: true,
  });
  f.approvals[0]!.status = "decided";
  f.approvals[0]!.answer = {
    answers: { "Which library?": ["luxon"], "Which checks?": ["Rust", "Bun"] },
  };
  await f.agent.refresh();
  expect(await answered).toEqual({
    behavior: "allow",
    updatedInput: {
      questions,
      answers: { "Which library?": "luxon", "Which checks?": "Rust, Bun" },
    },
  });
  // Declined: Claude Code hears that the owner did not answer.
  const declined = ask();
  await tick();
  f.approvals[1]!.status = "decided";
  f.approvals[1]!.answer = { declined: true };
  await f.agent.refresh();
  expect(await declined).toMatchObject({ behavior: "deny" });
});

test("an MCP server's form goes to the owner, and the reply is the owner's answer", async () => {
  const f = fixture();
  await f.start();
  const replied = f.options().onElicitation!(
    {
      serverName: "github",
      message: "Which repository?",
      mode: "form",
      requestedSchema: {
        type: "object",
        properties: { repo: { type: "string" } },
        required: ["repo"],
      },
    },
    { signal: new AbortController().signal, requestId: "e1" },
  );
  await tick();
  const body = f.calls.find(
    (c) => c.path === "/chat/approvals" && c.body,
  )!.body;
  expect(body).toMatchObject({
    kind: "form",
    native_request_id: "elicitation:e1",
    details: { server: "github", message: "Which repository?", mode: "form" },
  });
  f.approvals[0]!.status = "decided";
  f.approvals[0]!.answer = { action: "accept", content: { repo: "zerolux" } };
  await f.agent.refresh();
  expect(await replied).toEqual({
    action: "accept",
    content: { repo: "zerolux" },
  });
});

test("the owner's own input reaches the session as native user input, not a chat message", async () => {
  const f = fixture();
  await f.start();
  const before = f.inputs.length;
  await f.agent.say("/review the parser");
  await tick();
  expect(f.inputs.length).toBe(before + 1);
  const steered = f.inputs.at(-1)!;
  expect(steered.message.content).toBe("/review the parser");
  // Typed by the owner: its commands and mentions work as in the terminal.
  expect(steered.client_composed).toBeUndefined();
  expect(steered.priority).toBe("next");
  expect(f.calls.some((c) => c.path.includes("/chat/deliveries"))).toBe(false);
  await f.agent.say("then the docs", "queue");
  await tick();
  expect(f.inputs.at(-1)!.priority).toBe("later");
  // Interrupting stops the turn in progress first.
  f.state("running");
  await tick();
  await f.agent.say("stop, look here", "interrupt");
  await tick();
  expect(f.interrupts()).toBe(1);
  expect(f.inputs.at(-1)!.message.content).toBe("stop, look here");
});

test("images go with the owner's input as the harness's own image blocks", async () => {
  const f = fixture();
  await f.start();
  const dir = await mkdtemp(join(tmpdir(), "zcl-img-"));
  const path = join(dir, "shot.png");
  await writeFile(path, Buffer.from([1, 2, 3]));
  await f.agent.say("what is this?", "steer", [
    { path, media_type: "image/png" },
  ]);
  await tick();
  expect(f.inputs.at(-1)!.message.content).toEqual([
    {
      type: "image",
      source: { type: "base64", media_type: "image/png", data: "AQID" },
    },
    { type: "text", text: "what is this?" },
  ]);
  // An image that cannot be read sends nothing.
  const before = f.inputs.length;
  await expect(
    f.agent.say("again", "steer", [
      { path: join(dir, "missing.png"), media_type: "image/png" },
    ]),
  ).rejects.toThrow();
  await tick();
  expect(f.inputs.length).toBe(before);
  await rm(dir, { recursive: true, force: true });
});

test("the plan's usage is read from the session, without scanning transcripts, with the last rate-limit event", async () => {
  const f = fixture();
  await f.start();
  f.emitRaw({
    type: "rate_limit_event",
    rate_limit_info: { status: "allowed_warning", rateLimitType: "five_hour" },
    uuid: crypto.randomUUID(),
    session_id: "native",
  });
  await tick();
  const read = await f.agent.usage();
  expect(read.account).toEqual({
    email: "ines@example.com",
    subscriptionType: "max",
    apiProvider: "firstParty",
  });
  expect(read.usage).toMatchObject({
    subscription_type: "max",
    behaviors: null,
  });
  expect(read.rate_limit).toMatchObject({
    rate_limit_info: { status: "allowed_warning" },
  });
});

test("the harness's commands and skills are offered as the owner types them", async () => {
  const f = fixture();
  await f.start();
  expect(await f.agent.commands()).toEqual([
    {
      name: "review",
      description: "Review a change",
      argument_hint: "<path>",
      invoke: "/review",
    },
    {
      name: "compact",
      description: "Summarize the conversation",
      argument_hint: null,
      invoke: "/compact",
    },
  ]);
});

test("the session's text and reasoning stream to ZeroLux while a subagent's stay in its card", async () => {
  const f = fixture();
  await f.start();
  const event = (event: unknown, parent: string | null = null) =>
    f.emitRaw({
      type: "stream_event",
      event,
      parent_tool_use_id: parent,
      uuid: crypto.randomUUID(),
      session_id: "native",
    });
  f.state("running");
  event({ type: "message_start", message: { id: "msg" } });
  event({
    type: "content_block_start",
    index: 0,
    content_block: { type: "thinking", thinking: "" },
  });
  event({
    type: "content_block_delta",
    index: 0,
    delta: { type: "thinking_delta", thinking: "Planning" },
  });
  event({ type: "content_block_stop", index: 0 });
  event({
    type: "content_block_start",
    index: 1,
    content_block: { type: "text", text: "" },
  });
  event({
    type: "content_block_delta",
    index: 1,
    delta: { type: "text_delta", text: "Done" },
  });
  event(
    {
      type: "content_block_delta",
      index: 1,
      delta: { type: "text_delta", text: "subagent words" },
    },
    "task-tool",
  );
  f.state("idle");
  await tick();
  const live = f.calls
    .filter((c) => c.path === "/chat/sessions/link/live")
    .flatMap((c) => c.body.changes)
    .filter((change: { type: string }) => change.type !== "usage");
  expect(live).toEqual([
    { type: "append", item: "msg:0", kind: "thinking", text: "Planning" },
    { type: "done", item: "msg:0" },
    { type: "append", item: "msg:1", kind: "text", text: "Done" },
    { type: "clear" },
  ]);
  expect(f.options().includePartialMessages).toBe(true);
});

test("the owner's inputs show as waiting until the session takes them", async () => {
  const f = fixture();
  await f.start();
  f.state("running");
  await tick();
  await f.agent.say("then the docs", "queue");
  await tick();
  const id = f.inputs.at(-1)!.uuid as string;
  const queues = () =>
    f.calls
      .filter((c) => c.path === "/chat/sessions/link/live")
      .flatMap((c) => c.body.changes)
      .filter((change: { type: string }) => change.type === "queue");
  expect(queues().at(-1)).toEqual({
    type: "queue",
    items: [{ id, text: "then the docs" }],
  });
  f.consumed(id);
  await tick();
  expect(queues().at(-1)).toEqual({ type: "queue", items: [] });
});

test("an input ZeroLux keeps is held under its id until the session takes it, a command is not", async () => {
  const f = fixture();
  await f.start();
  f.state("running");
  await tick();
  const kept = "00000000-0000-4000-8000-000000000001";
  expect(
    await f.agent.say("then the docs", "steer", [], [kept, "joined-id"]),
  ).toBe(true);
  expect(await f.agent.say("/model other", "steer", [], ["command-id"])).toBe(
    false,
  );
  await tick();
  // The session's record names it by the first id ZeroLux keeps it by.
  expect(f.inputs.at(-2)!.uuid).toBe(kept);
  const queues = () =>
    f.calls
      .filter((c) => c.path === "/chat/sessions/link/live")
      .flatMap((c) => c.body.changes)
      .filter((change: { type: string }) => change.type === "queue");
  expect(
    queues()
      .at(-1)
      .items.map((item: { id: string }) => item.id),
  ).toEqual([kept, f.inputs.at(-1)!.uuid]);
  f.consumed(kept);
  await tick();
  expect(queues().at(-1).taken).toEqual([kept]);
  expect(queues().at(-1).items).toHaveLength(1);
});

test("a native update waits for owner input already accepted by the SDK but not consumed", async () => {
  const f = fixture();
  await f.start();
  try {
    expect(f.agent.busy).toBe(false);
    await f.agent.say("pending work", "queue");
    await tick();
    expect(f.inputs).toHaveLength(1);
    expect(f.agent.busy).toBe(true);
    expect(f.agent.updateReady).toBe(false);
    f.consumed(f.inputs[0]!.uuid as string);
    await tick();
    expect(f.agent.busy).toBe(false);
  } finally {
    f.agent.close();
  }
});

test("a legacy native receipt releases only the input it confirms", async () => {
  const f = fixture();
  await f.start();
  try {
    await f.agent.say("first", "queue");
    await f.agent.say("second", "queue");
    await tick();
    expect(f.agent.busy).toBe(true);
    f.emitRaw({ type: "assistant", user_message_uuid: f.inputs.at(-1)!.uuid });
    await tick();
    expect(f.agent.busy).toBe(true);
    f.consumed(f.inputs[0]!.uuid as string);
    await tick();
    expect(f.agent.busy).toBe(false);
  } finally {
    f.agent.close();
  }
});

test("a permission is allowed as far as Claude Code suggests, or denied with the owner's reason", async () => {
  const f = fixture();
  await f.start();
  const signal = new AbortController().signal;
  const rule = {
    type: "addRules" as const,
    rules: [{ toolName: "Bash", ruleContent: "bun test:*" }],
    behavior: "allow" as const,
    destination: "localSettings" as const,
  };
  const ask = (toolUseID: string, suggestions?: (typeof rule)[]) =>
    f.options().canUseTool!(
      "Bash",
      { command: "bun test" },
      { signal, toolUseID, requestId: toolUseID, suggestions },
    );
  const decide = async (
    index: number,
    decision: string,
    extra: { scope?: string; reason?: string },
  ) => {
    for (let i = 0; i < 50 && !f.approvals[index]; i++) await tick();
    Object.assign(f.approvals[index]!, {
      status: "decided",
      decision,
      ...extra,
    });
    await f.agent.refresh();
  };
  const session = ask("tool-1", [rule]);
  await decide(0, "allow", { scope: "session" });
  expect(await session).toEqual({
    behavior: "allow",
    updatedInput: { command: "bun test" },
    updatedPermissions: [{ ...rule, destination: "session" }],
  });
  const created = (tool: string) =>
    f.calls.find(
      (c) => c.path === "/chat/approvals" && c.body?.native_request_id === tool,
    )!.body;
  expect(created("tool-1").details.scopes).toEqual([
    "once",
    "session",
    "always",
  ]);
  const always = ask("tool-2", [rule]);
  await decide(1, "allow", { scope: "always" });
  expect(await always).toMatchObject({ updatedPermissions: [rule] });
  const denied = ask("tool-3");
  await decide(2, "deny", { reason: "Not on main" });
  expect(await denied).toEqual({ behavior: "deny", message: "Not on main" });
  expect(created("tool-3").details.scopes).toEqual(["once"]);
});

test("Claude's latest cumulative model counts include cache and side work once", async () => {
  const f = fixture();
  await f.start();
  const latest = () =>
    f.calls
      .flatMap((c) => c.body?.changes ?? [])
      .filter((change: { type: string }) => change.type === "usage")
      .at(-1);
  try {
    for (const output of [200, 400, 0]) {
      f.state("running");
      f.emitRaw({
        type: "result",
        subtype: "success",
        total_cost_usd: 0.25,
        usage: { input_tokens: 999 },
        modelUsage: output
          ? {
              one: {
                inputTokens: 10,
                outputTokens: output,
                thinkingTokens: 50,
                cacheReadInputTokens: 20,
                cacheCreationInputTokens: 30,
              },
              two: {
                inputTokens: 5,
                outputTokens: 2,
                cacheReadInputTokens: 0,
                cacheCreationInputTokens: 0,
              },
            }
          : {},
      });
      f.state("idle");
      await tick();
      expect(latest()).toMatchObject({
        context_tokens: 42_000,
        total_tokens: output ? output + 67 : 0,
      });
      await f.agent.reportUsage();
      await tick();
      expect(latest().total_tokens).toBe(output ? output + 67 : 0);
    }
  } finally {
    f.agent.close();
  }
});

test("a result arriving after the idle notice refreshes the session total", async () => {
  const f = fixture();
  await f.start();
  try {
    f.state("running");
    f.state("idle");
    await tick();
    f.emitRaw({
      type: "result",
      subtype: "success",
      modelUsage: {
        model: {
          inputTokens: 25,
          outputTokens: 1,
          cacheReadInputTokens: 0,
          cacheCreationInputTokens: 0,
        },
      },
    });
    await tick();
    const usage = f.calls
      .flatMap((c) => c.body?.changes ?? [])
      .filter((change: { type: string }) => change.type === "usage");
    expect(usage.at(-1)?.total_tokens).toBe(26);
  } finally {
    f.agent.close();
  }
});

test("how full the context is, and the cost so far, reach ZeroLux when a turn ends", async () => {
  const f = fixture();
  await f.start();
  f.state("running");
  f.emitRaw({ type: "result", subtype: "success", total_cost_usd: 0.25 });
  f.state("idle");
  await tick();
  await tick();
  const usage = f.calls
    .filter((c) => c.path === "/chat/sessions/link/live")
    .flatMap((c) => c.body.changes)
    .filter((change: { type: string }) => change.type === "usage");
  expect(usage.at(-1)).toEqual({
    type: "usage",
    context_tokens: 42_000,
    context_window: 200_000,
    cost_usd: 0.25,
  });
});

test.each([false, true])(
  "a measurement from before a settings change is discarded (finishes after refresh=%s)",
  async (after) => {
    let resolve!: (usage: { totalTokens: number; maxTokens: number }) => void;
    const pending = new Promise<{ totalTokens: number; maxTokens: number }>(
      (done) => (resolve = done),
    );
    let reads = 0;
    const f = fixture(async () =>
      ++reads === 1 ? pending : { totalTokens: 42_000, maxTokens: 1_000_000 },
    );
    try {
      await f.start();
      const old = f.agent.reportUsage();
      await tick();
      f.agent.invalidateUsage();
      const usage = () =>
        f.calls
          .flatMap((c) => c.body?.changes ?? [])
          .filter((change: { type: string }) => change.type === "usage");
      if (!after) {
        resolve({ totalTokens: 40_000, maxTokens: 200_000 });
        await old;
        expect(usage()).toEqual([]);
      }
      await f.agent.reportUsage();
      if (after) {
        resolve({ totalTokens: 40_000, maxTokens: 200_000 });
        await old;
      }
      await tick();
      expect(usage()).toEqual([
        {
          type: "usage",
          context_tokens: 42_000,
          context_window: 1_000_000,
          cost_usd: null,
        },
      ]);
      expect(f.contextReads).toEqual([
        { detail: "summary" },
        { detail: "summary" },
      ]);
      expect(f.inputs).toEqual([]);
    } finally {
      f.agent.close();
    }
  },
);

test("closing a query discards its pending context measurement", async () => {
  let resolve!: (usage: { totalTokens: number; maxTokens: number }) => void;
  const f = fixture(() => new Promise((done) => (resolve = done)));
  await f.start();
  const pending = f.agent.reportUsage();
  await tick();
  f.agent.close();
  resolve({ totalTokens: 42_000, maxTokens: 200_000 });
  await pending;
  expect(
    f.calls
      .flatMap((c) => c.body?.changes ?? [])
      .filter((change: { type: string }) => change.type === "usage"),
  ).toEqual([]);
});

test("a context read has a deadline and its late answer cannot replace unknown usage", async () => {
  let resolve!: (usage: { totalTokens: number; maxTokens: number }) => void;
  const f = fixture(() => new Promise((done) => (resolve = done)));
  await f.start();
  jest.useFakeTimers();
  try {
    const pending = f.agent.reportUsage();
    await Promise.resolve();
    jest.advanceTimersByTime(5000);
    await pending;
    resolve({ totalTokens: 42_000, maxTokens: 200_000 });
    jest.useRealTimers();
    await tick();
    const usage = f.calls
      .flatMap((c) => c.body?.changes ?? [])
      .filter((change: { type: string }) => change.type === "usage");
    expect(usage).toEqual([
      {
        type: "usage",
        context_tokens: null,
        context_window: null,
        cost_usd: null,
      },
    ]);
    expect(f.contextReads).toEqual([{ detail: "summary" }]);
    expect(f.inputs).toEqual([]);
  } finally {
    f.agent.close();
    jest.useRealTimers();
  }
});

test("a compaction is reported while it runs, inside a turn or between turns", async () => {
  const f = fixture();
  await f.start();
  const status = (status: string | null) =>
    f.emitRaw({ type: "system", subtype: "status", status });
  status("compacting");
  status("compacting");
  status(null);
  status("requesting");
  await tick();
  await tick();
  const compacting = f.calls
    .filter((c) => c.path === "/chat/sessions/link/live")
    .flatMap((c) => c.body.changes)
    .filter((change: { type: string }) => change.type === "compacting");
  expect(compacting).toEqual([
    { type: "compacting", active: true },
    { type: "compacting", active: false },
  ]);
});

test("the files go back to how they were before one of the session's messages", async () => {
  const f = fixture();
  await f.start();
  expect(f.options().enableFileCheckpointing).toBe(true);
  expect(await f.agent.rewindFiles("m1", true)).toEqual({
    canRewind: true,
    filesChanged: ["m1.txt"],
    insertions: 0,
  });
  expect((await f.agent.rewindFiles("m1", false)).insertions).toBe(3);
});
