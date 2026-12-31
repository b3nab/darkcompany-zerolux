import { expect, test } from "bun:test";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { LocalControl } from "@zerolux/bridge";
import setupChatExtension, { runCommand } from "./chat-extension.ts";

// These lifecycle fixtures have no model configured, but still expose the native SDK accessor.
const chatExtension = (
  api: ExtensionAPI,
  policy?: Parameters<typeof setupChatExtension>[1],
  code?: Parameters<typeof setupChatExtension>[2],
) =>
  code
    ? setupChatExtension(
        { ...api, getThinkingLevel: () => "off" },
        policy,
        code,
      )
    : setupChatExtension({ ...api, getThinkingLevel: () => "off" }, policy);

function rpc(endpoint: string, body: unknown): Promise<any> {
  return new Promise((resolve, reject) => {
    const socket = connect(endpoint);
    let text = "";
    socket.setTimeout(5000, () => socket.destroy(new Error("fixture timeout")));
    socket.setEncoding("utf8");
    socket.on("connect", () => socket.write(JSON.stringify(body) + "\n"));
    socket.on("data", (chunk) => {
      text += chunk;
    });
    socket.on("error", reject);
    socket.on("end", () => {
      try {
        if (!text)
          throw new Error(
            `Empty fixture response to ${(body as { method: string }).method}`,
          );
        resolve(JSON.parse(text));
      } catch (error) {
        reject(error);
      }
    });
  });
}
const unixTest = process.platform === "win32" ? test.skip : test;
unixTest.each(["identity", "ready"] as const)(
  "off during %s rejects a late pairing ACK and closes owned resources",
  async (phase) => {
    const root = await mkdtemp(join(tmpdir(), "zpr-"));
    const workspace = await realpath(root),
      ui = join(root, "ui.log"),
      executable = join(root, "zerolux");
    await writeFile(ui, "");
    await writeFile(
      executable,
      `#!/bin/sh
IFS= read -r init
printf '{"type":"invalidate"}\\n'
while IFS= read -r line; do :; done
printf 'closed' > "$HOME/subscriber-closed"
`,
      { mode: 0o700 },
    );
    let enterReady!: () => void, releaseReady!: () => void;
    const entered = new Promise<void>((resolve) => {
      enterReady = resolve;
    });
    const released = new Promise<void>((resolve) => {
      releaseReady = resolve;
    });
    const statuses: string[] = [];
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        expect(request.headers.get("authorization")).toBe(
          "Bearer FIXTURE_TOKEN",
        );
        if (new URL(request.url).pathname === "/api/chat/inbox") {
          if (phase === "identity") {
            enterReady();
            await released;
          }
          return Response.json({
            session: {
              id: "link",
              actor_id: "pi",
              harness: "pi",
              native_session_id: "11111111-1111-4111-8111-111111111111",
              workspace,
              status: "connecting",
            },
            conversations: [],
            deliveries: [],
          });
        }
        const body = (await request.json()) as { status: string };
        if (body.status === "connected") {
          enterReady();
          await released;
        }
        statuses.push(body.status);
        return Response.json({});
      },
    });
    const native = Bun.spawn(
      [
        process.execPath,
        fileURLToPath(new URL("./fixtures/chat-harness.ts", import.meta.url)),
      ],
      {
        cwd: root,
        env: {
          PATH: process.env.PATH ?? "",
          HOME: root,
          PI_CODING_AGENT_DIR: root,
          TMPDIR: root,
          ZEROLUX_FIXTURE_UI_LOG: ui,
        },
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    try {
      const reader = native.stdout.getReader();
      const first = await reader.read();
      reader.releaseLock();
      expect(new TextDecoder().decode(first.value)).toContain("READY");
      const registry = join(root, "zerolux-links");
      const record = JSON.parse(
        await readFile(join(registry, (await readdir(registry))[0]!), "utf8"),
      );
      const call = (body: object) =>
        rpc(record.endpoint, { nonce: record.nonce, ...body });
      const paired = call({
        method: "pair",
        native_session_id: record.native_session_id,
        workspace,
        base_url: server.url.origin,
        token: "FIXTURE_TOKEN",
        executable,
      }).catch((error) => ({ ok: false, error }));
      await entered;
      expect((await call({ method: "describe" })).paired).toBe(true);
      process.kill(native.pid, "SIGUSR1"); // Invoke the actual registered off command.
      let stopped = false;
      for (let i = 0; i < 100; i++) {
        if ((await readFile(ui, "utf8")).includes("OFF_REQUESTED")) {
          stopped = true;
          break;
        }
        await Bun.sleep(10);
      }
      expect(stopped).toBe(true);
      expect(statuses).toEqual([]); // attention must not overtake the in-flight connected update.
      releaseReady();
      expect((await paired).ok).toBe(false);
      expect(statuses).toEqual(
        phase === "ready" ? ["connected", "attention"] : [],
      );
      expect(
        await readFile(join(root, "subscriber-closed"), "utf8").catch(
          () => null,
        ),
      ).toBe(phase === "ready" ? "closed" : null);
      expect((await call({ method: "describe" })).paired).toBe(false);
    } catch (error) {
      if (native.exitCode !== null)
        console.error(await new Response(native.stderr).text());
      throw error;
    } finally {
      releaseReady();
      native.kill("SIGTERM");
      const exited = await Promise.race([
        native.exited.then(() => true),
        Bun.sleep(3000).then(() => false),
      ]);
      if (!exited) {
        native.kill("SIGKILL");
        await native.exited;
      }
      server.stop(true);
      await rm(root, { recursive: true, force: true });
    }
  },
  15000,
);

unixTest.each([
  ["zerolux", false],
  ["zerolux", true],
  ["zerolux-desktop", false],
  ["zerolux-desktop", true],
] as const)(
  "a CLI-to-desktop %s relink preserves the native session (pi busy: %p)",
  async (binary, busy) => {
    const root = await mkdtemp(join(tmpdir(), "zpr-"));
    const workspace = await realpath(root),
      executable = join(root, "zerolux"),
      desktopExecutable = join(root, "desktop", binary);
    // Each subscriber records its token on join and its exit on stdin EOF.
    await writeFile(
      executable,
      `#!/bin/sh
IFS= read -r init
case "$init" in *TOKEN_2*) name=second ;; *) name=first ;; esac
printf '{"type":"invalidate"}\\n'
while IFS= read -r line; do :; done
printf 'closed' > "$HOME/$name-closed"
`,
      { mode: 0o700 },
    );
    await mkdir(join(root, "desktop"));
    await copyFile(executable, desktopExecutable);
    const statuses: string[] = [];
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const auth = request.headers.get("authorization");
        expect([
          "Bearer TOKEN_1",
          "Bearer TOKEN_2",
          "Bearer TOKEN_X",
        ]).toContain(auth!);
        if (new URL(request.url).pathname === "/api/chat/inbox")
          return Response.json({
            session: {
              id:
                auth === "Bearer TOKEN_1"
                  ? "link-1"
                  : auth === "Bearer TOKEN_X"
                    ? "link-x"
                    : "link-2",
              actor_id: "pi",
              harness: "pi",
              native_session_id: "11111111-1111-4111-8111-111111111111",
              workspace,
              status: "connecting",
            },
            conversations: [],
            deliveries: [],
          });
        if (new URL(request.url).pathname.endsWith("/status"))
          statuses.push(
            `${auth}:${((await request.json()) as { status: string }).status}`,
          );
        return Response.json({});
      },
    });
    const native = Bun.spawn(
      [
        process.execPath,
        fileURLToPath(new URL("./fixtures/chat-harness.ts", import.meta.url)),
      ],
      {
        cwd: root,
        env: {
          PATH: process.env.PATH ?? "",
          HOME: root,
          PI_CODING_AGENT_DIR: root,
          TMPDIR: root,
          // Busy: the relink after a reload must not wait for pi to be idle.
          ...(busy ? { ZEROLUX_FIXTURE_BUSY: "1" } : {}),
        },
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    try {
      const reader = native.stdout.getReader();
      expect(new TextDecoder().decode((await reader.read()).value)).toContain(
        "READY",
      );
      reader.releaseLock();
      const registry = join(root, "zerolux-links");
      const record = JSON.parse(
        await readFile(join(registry, (await readdir(registry))[0]!), "utf8"),
      );
      // `null`: a kernel that does not say which workspace it serves.
      const pair = (
        token: string,
        workspace_id: string | null = "workspace-fixture",
      ) =>
        rpc(record.endpoint, {
          nonce: record.nonce,
          method: "pair",
          native_session_id: record.native_session_id,
          workspace,
          ...(workspace_id === null ? {} : { workspace_id }),
          base_url: server.url.origin,
          token,
          executable: token === "TOKEN_2" ? desktopExecutable : executable,
        });
      const first = await pair("TOKEN_1");
      expect(first.ok).toBe(true);
      // A kernel that names no workspace cannot join a session linked by one that does.
      // The control channel answers with a generic failure: the reason stays in pi's log.
      expect((await pair("TOKEN_X", null)).ok).toBe(false);
      // Another workspace adds its own link, next to the first one: no takeover.
      const other = await pair("TOKEN_X", "workspace-other");
      expect(other.ok).toBe(true);
      expect(other.link_id).not.toBe(first.link_id);
      expect(
        await readFile(join(root, "first-closed"), "utf8").catch(() => null),
      ).toBe(null);
      const second = await pair("TOKEN_2");
      expect(second.ok).toBe(true);
      expect(second.link_id).not.toBe(first.link_id);
      expect(await readFile(join(root, "first-closed"), "utf8")).toBe("closed");
      expect(
        await readFile(join(root, "second-closed"), "utf8").catch(() => null),
      ).toBe(null);
      const described = await rpc(record.endpoint, {
        nonce: record.nonce,
        method: "describe",
      });
      expect(described.paired).toBe(true);
      expect(described.native_session_id).toBe(record.native_session_id);
      expect(described.instance_id).toBe(record.instance_id);
      // The live pi also lists the machine's pi sessions through its SDK, in-process.
      const listed = await rpc(record.endpoint, {
        nonce: record.nonce,
        method: "sessions",
      });
      expect(listed.ok).toBe(true);
      expect(Array.isArray(listed.sessions)).toBe(true);
      // The revoked link is not told anything; the other workspace's link and the new one
      // each reported ready to their own kernel.
      expect(statuses).toEqual([
        "Bearer TOKEN_1:connected",
        "Bearer TOKEN_X:connected",
        "Bearer TOKEN_2:connected",
      ]);
    } catch (error) {
      if (native.exitCode !== null)
        console.error(await new Response(native.stderr).text());
      throw error;
    } finally {
      native.kill("SIGTERM");
      const exited = await Promise.race([
        native.exited.then(() => true),
        Bun.sleep(3000).then(() => false),
      ]);
      if (!exited) {
        native.kill("SIGKILL");
        await native.exited;
      }
      server.stop(true);
      await rm(root, { recursive: true, force: true });
    }
  },
  15000,
);

unixTest(
  "during a relink, pi's events reach the new link: the owner's input keeps Stop from cancelling",
  async () => {
    const root = await mkdtemp(join(tmpdir(), "zpr-"));
    const workspace = await realpath(root),
      executable = join(root, "zerolux");
    // The first subscriber takes a second to stop: pi's events arrive meanwhile.
    await writeFile(
      executable,
      `#!/bin/sh
IFS= read -r init
printf '{"type":"invalidate"}\\n'
while IFS= read -r line; do :; done
case "$init" in *TOKEN_1*) sleep 1 ;; esac
`,
      { mode: 0o700 },
    );
    const delivery = {
      id: "d1",
      session_id: "link-1",
      status: "stored",
      message: {
        id: "m1",
        conversation_id: "room",
        author_id: "owner",
        text: "hello",
        seq: 1,
      },
    };
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const link =
          request.headers.get("authorization") === "Bearer TOKEN_1"
            ? "link-1"
            : "link-2";
        const path = new URL(request.url).pathname;
        if (path === "/api/chat/inbox")
          return Response.json({
            session: {
              id: link,
              actor_id: "pi",
              harness: "pi",
              native_session_id: "11111111-1111-4111-8111-111111111111",
              workspace,
              status: "connected",
            },
            conversations: [
              {
                id: "room",
                kind: "group",
                title: "General",
                paused: false,
                members: [
                  {
                    actor_id: "owner",
                    name: "Owner",
                    kind: "human",
                    session_id: null,
                  },
                  {
                    actor_id: "pi",
                    name: "pi",
                    kind: "agent",
                    session_id: link,
                  },
                ],
              },
            ],
            deliveries: [delivery],
          });
        if (path.endsWith("/dispatch")) {
          delivery.status = "uncertain";
          return Response.json({ delivery, message: delivery.message });
        }
        return Response.json({});
      },
    });
    const handlers = new Map<string, (event: any, ctx: any) => unknown>();
    let command!: { handler(args: string, ctx: unknown): Promise<void> };
    let idle = true,
      aborts = 0;
    const sent: unknown[] = [];
    const ctx = {
      cwd: root,
      sessionManager: {
        getSessionId: () => "11111111-1111-4111-8111-111111111111",
        getSessionName: () => "fixture",
      },
      isIdle: () => idle,
      hasPendingMessages: () => false,
      abort: () => {
        aborts++;
      },
      ui: { setStatus() {}, notify() {} },
    };
    const agentDir = process.env.PI_CODING_AGENT_DIR;
    process.env.PI_CODING_AGENT_DIR = root;
    chatExtension({
      on: (name: string, handler: (event: any, ctx: any) => unknown) => {
        handlers.set(name, handler);
      },
      registerTool() {},
      getActiveTools: () => [],
      setActiveTools() {},
      registerCommand: (_: string, value: typeof command) => {
        command = value;
      },
      sendUserMessage: (message: unknown) => {
        sent.push(message);
      },
      events: { on: () => () => {}, emit() {} },
    } as unknown as ExtensionAPI);
    try {
      await handlers.get("session_start")!({}, ctx);
      const registry = join(root, "zerolux-links");
      const record = JSON.parse(
        await readFile(join(registry, (await readdir(registry))[0]!), "utf8"),
      );
      // `null`: a kernel that does not say which workspace it serves.
      const pair = (
        token: string,
        workspace_id: string | null = "workspace-fixture",
      ) =>
        rpc(record.endpoint, {
          nonce: record.nonce,
          method: "pair",
          native_session_id: record.native_session_id,
          workspace,
          ...(workspace_id === null ? {} : { workspace_id }),
          base_url: server.url.origin,
          token,
          executable,
        });
      expect((await pair("TOKEN_1")).ok).toBe(true);
      for (let i = 0; i < 100 && !sent.length; i++) await Bun.sleep(20);
      expect(sent).toHaveLength(1); // The chat message started pi's turn.
      idle = false;
      await handlers.get("agent_start")!({}, ctx);
      await handlers.get("message_start")!(
        {
          message: {
            role: "user",
            content: sent[0],
          },
        },
        ctx,
      );
      const relinked = pair("TOKEN_2"); // The kernel restarted.
      await Bun.sleep(300); // The old subscriber is still stopping.
      await handlers.get("input")!({ source: "interactive" }, ctx);
      expect((await relinked).ok).toBe(true);
      await command.handler("off", ctx);
      expect(aborts).toBe(0); // The owner's own turn is not cancelled.
    } finally {
      await command?.handler("off", ctx);
      await handlers.get("session_shutdown")?.({}, ctx);
      if (agentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
      else process.env.PI_CODING_AGENT_DIR = agentDir;
      server.stop(true);
      await rm(root, { recursive: true, force: true });
    }
  },
  15000,
);

unixTest(
  "a pi dialog that opened while a chat message was on its way leaves no notice once it closes",
  async () => {
    const root = await mkdtemp(join(tmpdir(), "zpr-"));
    const workspace = await realpath(root),
      executable = join(root, "zerolux");
    await writeFile(
      executable,
      `#!/bin/sh
IFS= read -r init
printf '{"type":"invalidate"}\\n'
while IFS= read -r line; do :; done
`,
      { mode: 0o700 },
    );
    const delivery = {
      id: "d1",
      session_id: "link-1",
      status: "stored",
      message: {
        id: "m1",
        conversation_id: "room",
        author_id: "owner",
        text: "hello",
        seq: 1,
      },
    };
    const statuses: { status: string; reason?: string }[] = [];
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const path = new URL(request.url).pathname;
        if (path === "/api/chat/inbox")
          return Response.json({
            session: {
              id: "link-1",
              actor_id: "pi",
              harness: "pi",
              native_session_id: "11111111-1111-4111-8111-111111111111",
              workspace,
              status: statuses.at(-1)?.status ?? "connected",
            },
            conversations: [
              {
                id: "room",
                kind: "group",
                title: "General",
                paused: false,
                members: [
                  {
                    actor_id: "owner",
                    name: "Owner",
                    kind: "human",
                    session_id: null,
                  },
                  {
                    actor_id: "pi",
                    name: "pi",
                    kind: "agent",
                    session_id: "link-1",
                  },
                ],
              },
            ],
            deliveries: delivery.status === "notified" ? [] : [delivery],
          });
        if (path.endsWith("/dispatch")) {
          delivery.status = "uncertain";
          return Response.json({ delivery, message: delivery.message });
        }
        if (path.endsWith("/receipt")) {
          delivery.status = (await request.json()).status;
          return Response.json({ delivery });
        }
        if (path.endsWith("/status")) statuses.push(await request.json());
        return Response.json({});
      },
    });
    const handlers = new Map<string, (event: any, ctx: any) => unknown>();
    let command!: { handler(args: string, ctx: unknown): Promise<void> };
    let idle = true;
    const sent: unknown[] = [];
    const ctx = {
      cwd: root,
      sessionManager: {
        getSessionId: () => "11111111-1111-4111-8111-111111111111",
        getSessionName: () => "fixture",
      },
      isIdle: () => idle,
      hasPendingMessages: () => false,
      abort() {},
      ui: { setStatus() {}, notify() {} },
    };
    const agentDir = process.env.PI_CODING_AGENT_DIR;
    process.env.PI_CODING_AGENT_DIR = root;
    chatExtension({
      on: (name: string, handler: (event: any, ctx: any) => unknown) => {
        handlers.set(name, handler);
      },
      registerTool() {},
      getActiveTools: () => [],
      setActiveTools() {},
      registerCommand: (_: string, value: typeof command) => {
        command = value;
      },
      sendUserMessage: (message: unknown) => {
        sent.push(message);
      },
      events: { on: () => () => {}, emit() {} },
    } as unknown as ExtensionAPI);
    try {
      await handlers.get("session_start")!({}, ctx);
      const registry = join(root, "zerolux-links");
      const record = JSON.parse(
        await readFile(join(registry, (await readdir(registry))[0]!), "utf8"),
      );
      const paired = await rpc(record.endpoint, {
        nonce: record.nonce,
        method: "pair",
        native_session_id: record.native_session_id,
        workspace,
        workspace_id: "workspace-fixture",
        base_url: server.url.origin,
        token: "TOKEN",
        executable,
      });
      expect(paired.ok).toBe(true);
      for (let i = 0; i < 100 && !sent.length; i++) await Bun.sleep(20);
      expect(sent).toHaveLength(1);
      // An extension asks a question while the message is on its way into pi.
      await handlers.get("ui_prompt_start")!({}, ctx);
      for (let i = 0; i < 100 && statuses.at(-1)?.status !== "attention"; i++)
        await Bun.sleep(20);
      expect(statuses.at(-1)?.status).toBe("attention");
      // pi takes the message meanwhile; the dialog closes after.
      idle = false;
      await handlers.get("agent_start")!({}, ctx);
      await handlers.get("message_start")!(
        { message: { role: "user", content: sent[0] } },
        ctx,
      );
      for (let i = 0; i < 100 && delivery.status !== "notified"; i++)
        await Bun.sleep(20);
      expect(delivery.status).toBe("notified");
      await Bun.sleep(100);
      await handlers.get("ui_prompt_end")!({}, ctx);
      for (let i = 0; i < 50 && statuses.at(-1)?.status !== "connected"; i++)
        await Bun.sleep(20);
      expect(statuses.at(-1)).toEqual({ status: "connected" });
    } finally {
      await command?.handler("off", ctx);
      await handlers.get("session_shutdown")?.({}, ctx);
      if (agentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
      else process.env.PI_CODING_AGENT_DIR = agentDir;
      server.stop(true);
      await rm(root, { recursive: true, force: true });
    }
  },
  15000,
);

unixTest(
  "a Stop while the old subscriber is stopping ends the relink: no new subscriber starts",
  async () => {
    const root = await mkdtemp(join(tmpdir(), "zpr-"));
    const workspace = await realpath(root),
      executable = join(root, "zerolux"),
      started = join(root, "second-started");
    await writeFile(
      executable,
      `#!/bin/sh
IFS= read -r init
case "$init" in *TOKEN_2*) printf started > '${started}' ;; esac
printf '{"type":"invalidate"}\\n'
while IFS= read -r line; do :; done
case "$init" in *TOKEN_1*) sleep 1 ;; esac
`,
      { mode: 0o700 },
    );
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request) {
        const link =
          request.headers.get("authorization") === "Bearer TOKEN_1"
            ? "link-1"
            : "link-2";
        if (new URL(request.url).pathname === "/api/chat/inbox")
          return Response.json({
            session: {
              id: link,
              actor_id: "pi",
              harness: "pi",
              native_session_id: "11111111-1111-4111-8111-111111111111",
              workspace,
              status: "connected",
            },
            conversations: [],
            deliveries: [],
          });
        return Response.json({});
      },
    });
    const handlers = new Map<string, (event: any, ctx: any) => unknown>();
    let command!: { handler(args: string, ctx: unknown): Promise<void> };
    const ctx = {
      cwd: root,
      sessionManager: {
        getSessionId: () => "11111111-1111-4111-8111-111111111111",
        getSessionName: () => "fixture",
      },
      isIdle: () => true,
      hasPendingMessages: () => false,
      abort() {},
      ui: { setStatus() {}, notify() {} },
    };
    const agentDir = process.env.PI_CODING_AGENT_DIR;
    process.env.PI_CODING_AGENT_DIR = root;
    chatExtension({
      on: (name: string, handler: (event: any, ctx: any) => unknown) => {
        handlers.set(name, handler);
      },
      registerTool() {},
      getActiveTools: () => [],
      setActiveTools() {},
      registerCommand: (_: string, value: typeof command) => {
        command = value;
      },
      sendUserMessage() {},
      events: { on: () => () => {}, emit() {} },
    } as unknown as ExtensionAPI);
    try {
      await handlers.get("session_start")!({}, ctx);
      const registry = join(root, "zerolux-links");
      const record = JSON.parse(
        await readFile(join(registry, (await readdir(registry))[0]!), "utf8"),
      );
      const call = (body: object) =>
        rpc(record.endpoint, { nonce: record.nonce, ...body });
      const pair = (token: string) =>
        call({
          method: "pair",
          native_session_id: record.native_session_id,
          workspace,
          base_url: server.url.origin,
          token,
          executable,
        });
      expect((await pair("TOKEN_1")).ok).toBe(true);
      const relinked = pair("TOKEN_2");
      await Bun.sleep(300); // The old subscriber is still stopping.
      await command.handler("off", ctx); // The owner stops the agent.
      expect((await relinked).ok).toBe(false);
      await Bun.sleep(200);
      expect(await readFile(started, "utf8").catch(() => null)).toBe(null);
      expect((await call({ method: "describe" })).paired).toBe(false);
    } finally {
      await handlers.get("session_shutdown")?.({}, ctx);
      if (agentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
      else process.env.PI_CODING_AGENT_DIR = agentDir;
      server.stop(true);
      await rm(root, { recursive: true, force: true });
    }
  },
  15000,
);

unixTest(
  "Stop of one workspace's link leaves the other's link and turn alone; the last Stop cancels its own turn",
  async () => {
    const root = await mkdtemp(join(tmpdir(), "zpr-"));
    const workspace = await realpath(root),
      executable = join(root, "zerolux");
    // Each subscriber records its exit on stdin EOF, by the token it was started with.
    await writeFile(
      executable,
      `#!/bin/sh
IFS= read -r init
case "$init" in *TOKEN_B2*) name=b2 ;; *TOKEN_B*) name=b ;; *) name=a ;; esac
printf '{"type":"invalidate"}\\n'
while IFS= read -r line; do :; done
printf 'closed' > "${root}/$name-closed"
`,
      { mode: 0o700 },
    );
    // Workspace B has a message for the agent; A has nothing.
    const delivery = {
      id: "d1",
      session_id: "link-b",
      status: "stored",
      message: {
        id: "m1",
        conversation_id: "room-b",
        author_id: "owner",
        text: "hello from B",
        seq: 1,
      },
    };
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const auth = request.headers.get("authorization");
        const b = auth === "Bearer TOKEN_B" || auth === "Bearer TOKEN_B2";
        const link = b ? "link-b" : "link-a";
        const path = new URL(request.url).pathname;
        if (path === "/api/chat/inbox")
          return Response.json({
            session: {
              id: link,
              actor_id: "pi",
              harness: "pi",
              native_session_id: "11111111-1111-4111-8111-111111111111",
              workspace,
              status: "connected",
            },
            workspace: b
              ? { id: "ws-b", name: "B" }
              : { id: "ws-a", name: "A" },
            conversations: b
              ? [
                  {
                    id: "room-b",
                    kind: "group",
                    title: "General",
                    paused: false,
                    members: [
                      {
                        actor_id: "owner",
                        name: "Owner",
                        kind: "human",
                        session_id: null,
                      },
                      {
                        actor_id: "pi",
                        name: "pi",
                        kind: "agent",
                        session_id: link,
                      },
                    ],
                  },
                ]
              : [],
            deliveries: b ? [delivery] : [],
          });
        if (path.endsWith("/dispatch")) {
          delivery.status = "uncertain";
          return Response.json({ delivery, message: delivery.message });
        }
        return Response.json({});
      },
    });
    const handlers = new Map<string, (event: any, ctx: any) => unknown>();
    let command!: { handler(args: string, ctx: unknown): Promise<void> };
    let idle = true,
      aborts = 0;
    const sent: unknown[] = [];
    const ctx = {
      cwd: root,
      sessionManager: {
        getSessionId: () => "11111111-1111-4111-8111-111111111111",
        getSessionName: () => "fixture",
      },
      isIdle: () => idle,
      hasPendingMessages: () => false,
      abort: () => {
        aborts++;
      },
      ui: { setStatus() {}, notify() {} },
    };
    const agentDir = process.env.PI_CODING_AGENT_DIR;
    process.env.PI_CODING_AGENT_DIR = root;
    chatExtension({
      on: (name: string, handler: (event: any, ctx: any) => unknown) => {
        handlers.set(name, handler);
      },
      registerTool() {},
      getActiveTools: () => [],
      setActiveTools() {},
      registerCommand: (_: string, value: typeof command) => {
        command = value;
      },
      sendUserMessage: (message: unknown) => {
        sent.push(message);
      },
      events: { on: () => () => {}, emit() {} },
    } as unknown as ExtensionAPI);
    const closed = (name: string) =>
      readFile(join(root, `${name}-closed`), "utf8").catch(() => null);
    try {
      await handlers.get("session_start")!({}, ctx);
      const registry = join(root, "zerolux-links");
      const record = JSON.parse(
        await readFile(join(registry, (await readdir(registry))[0]!), "utf8"),
      );
      const control = (body: Record<string, unknown>) =>
        rpc(record.endpoint, { nonce: record.nonce, ...body });
      const pair = (token: string, workspace_id: string) =>
        control({
          method: "pair",
          native_session_id: record.native_session_id,
          workspace,
          workspace_id,
          base_url: server.url.origin,
          token,
          executable,
        });
      const a = await pair("TOKEN_A", "ws-a");
      const b = await pair("TOKEN_B", "ws-b");
      expect(a.ok && b.ok).toBe(true);
      // B's message starts pi's turn: that turn is B's.
      for (let i = 0; i < 100 && !sent.length; i++) await Bun.sleep(20);
      expect(sent).toHaveLength(1);
      idle = false;
      await handlers.get("agent_start")!({}, ctx);
      await handlers.get("message_start")!(
        { message: { role: "user", content: sent[0] } },
        ctx,
      );
      // Stop from workspace A: only A's link ends. B's turn is not cancelled, B's
      // subscriber keeps running, pi is still paired.
      expect((await control({ method: "stop", link_id: a.link_id })).ok).toBe(
        true,
      );
      expect(await closed("a")).toBe("closed");
      expect(await closed("b")).toBe(null);
      expect(aborts).toBe(0);
      expect((await control({ method: "describe" })).paired).toBe(true);
      // The native turn was shared: removing A must not turn B into a private audience.
      expect((await control({ method: "turn" })).delivery).toBe(null);
      // B's kernel relinks (restart): a new token is not a Stop either.
      const relinked = await pair("TOKEN_B2", "ws-b");
      expect(relinked.ok).toBe(true);
      expect(await closed("b")).toBe("closed");
      expect(aborts).toBe(0);
      expect((await control({ method: "describe" })).paired).toBe(true);
      // Stop from B, the last link, cancels the turn B started and ends pairing.
      expect(
        (await control({ method: "stop", link_id: relinked.link_id })).ok,
      ).toBe(true);
      expect(await closed("b2")).toBe("closed");
      expect(aborts).toBe(1);
      expect((await control({ method: "describe" })).paired).toBe(false);
    } finally {
      await command?.handler("off", ctx);
      await handlers.get("session_shutdown")?.({}, ctx);
      if (agentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
      else process.env.PI_CODING_AGENT_DIR = agentDir;
      server.stop(true);
      await rm(root, { recursive: true, force: true });
    }
  },
  15000,
);

unixTest(
  "Stop of the workspace that started the turn, while another workspace's steer is queued in it",
  async () => {
    const root = await mkdtemp(join(tmpdir(), "zpr-"));
    const workspace = await realpath(root),
      executable = join(root, "zerolux");
    // B's subscriber tells its link to look again a little later: B's message arrives
    // while A's turn is running.
    await writeFile(
      executable,
      `#!/bin/sh
IFS= read -r init
printf '{"type":"invalidate"}\\n'
case "$init" in *TOKEN_B*) sleep 0.5; printf '{"type":"invalidate"}\\n' ;; esac
while IFS= read -r line; do :; done
`,
      { mode: 0o700 },
    );
    const message = (id: string, room: string, text: string) => ({
      id,
      conversation_id: room,
      author_id: "owner",
      text,
      seq: 1,
    });
    const a = {
      id: "da",
      session_id: "link-a",
      status: "stored",
      message: message("ma", "room-a", "A starts the turn"),
    };
    const b = {
      id: "db",
      session_id: "link-b",
      status: "stored",
      message: message("mb", "room-b", "B joins while A runs"),
    };
    let bVisible = false;
    const room = (id: string, link: string) => ({
      id,
      kind: "group",
      title: "General",
      paused: false,
      members: [
        { actor_id: "owner", name: "Owner", kind: "human", session_id: null },
        { actor_id: "pi", name: "pi", kind: "agent", session_id: link },
      ],
    });
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const isB = request.headers.get("authorization") === "Bearer TOKEN_B";
        const link = isB ? "link-b" : "link-a";
        const path = new URL(request.url).pathname;
        if (path === "/api/chat/inbox")
          return Response.json({
            session: {
              id: link,
              actor_id: "pi",
              harness: "pi",
              native_session_id: "11111111-1111-4111-8111-111111111111",
              workspace,
              status: "connected",
            },
            workspace: isB
              ? { id: "ws-b", name: "B" }
              : { id: "ws-a", name: "A" },
            conversations: [room(isB ? "room-b" : "room-a", link)],
            deliveries: isB ? (bVisible ? [b] : []) : [a],
          });
        if (path.endsWith("/dispatch")) {
          const delivery = path.includes("/db/") ? b : a;
          delivery.status = "uncertain";
          return Response.json({ delivery, message: delivery.message });
        }
        return Response.json({});
      },
    });
    const handlers = new Map<string, (event: any, ctx: any) => unknown>();
    let command!: { handler(args: string, ctx: unknown): Promise<void> };
    let idle = true,
      aborts = 0;
    const sent: { content: string; options?: unknown }[] = [];
    const ctx = {
      cwd: root,
      sessionManager: {
        getSessionId: () => "11111111-1111-4111-8111-111111111111",
        getSessionName: () => "fixture",
      },
      isIdle: () => idle,
      hasPendingMessages: () => false,
      abort: () => {
        aborts++;
      },
      ui: { setStatus() {}, notify() {} },
    };
    const agentDir = process.env.PI_CODING_AGENT_DIR;
    process.env.PI_CODING_AGENT_DIR = root;
    chatExtension({
      on: (name: string, handler: (event: any, ctx: any) => unknown) => {
        handlers.set(name, handler);
      },
      registerTool() {},
      getActiveTools: () => [],
      setActiveTools() {},
      registerCommand: (_: string, value: typeof command) => {
        command = value;
      },
      sendUserMessage: (content: string, options?: unknown) => {
        sent.push({ content, options });
      },
      getCommands: () => [
        {
          name: "zerolux-chat",
          description: "ZeroLux chat",
          source: "extension",
        },
        {
          name: "skill:review",
          description: "Review a change",
          source: "skill",
        },
      ],
      events: { on: () => () => {}, emit() {} },
    } as unknown as ExtensionAPI);
    try {
      await handlers.get("session_start")!({}, ctx);
      const registry = join(root, "zerolux-links");
      const record = JSON.parse(
        await readFile(join(registry, (await readdir(registry))[0]!), "utf8"),
      );
      const control = (body: Record<string, unknown>) =>
        rpc(record.endpoint, { nonce: record.nonce, ...body });
      const pair = (token: string, workspace_id: string) =>
        control({
          method: "pair",
          native_session_id: record.native_session_id,
          workspace,
          workspace_id,
          base_url: server.url.origin,
          token,
          executable,
        });
      const linkA = await pair("TOKEN_A", "ws-a");
      expect(linkA.ok).toBe(true);
      // A's message starts the turn.
      for (let i = 0; i < 100 && !sent.length; i++) await Bun.sleep(20);
      expect(sent).toHaveLength(1);
      idle = false;
      await handlers.get("agent_start")!({}, ctx);
      await handlers.get("message_start")!(
        { message: { role: "user", content: sent[0]!.content } },
        ctx,
      );
      const exclusive = await control({ method: "turn" });
      expect(exclusive.delivery).toBe("da");
      expect(exclusive.link_id).toBe("link-a");
      expect(exclusive.fingerprint).toMatch(/^[a-f0-9]{64}$/);
      // B links and, while A's turn runs, its message is queued as a steer that pi has
      // not presented yet (no message_start for it).
      expect((await pair("TOKEN_B", "ws-b")).ok).toBe(true);
      bVisible = true;
      for (let i = 0; i < 100 && sent.length < 2; i++) await Bun.sleep(20);
      expect(sent).toHaveLength(2);
      expect(sent[1]!.content).toContain("B joins while A runs");
      expect((await control({ method: "turn" })).delivery).toBe(null);
      // Stop from A: the turn A started now carries B's pending work, so it is not
      // cancelled from under B.
      expect(
        (await control({ method: "stop", link_id: linkA.link_id })).ok,
      ).toBe(true);
      expect(aborts).toBe(0);
      expect((await control({ method: "describe" })).paired).toBe(true);
      // The owner's direct input: always steered, accepted once seen entering the context.
      const asked = control({
        method: "input",
        link_id: "link-b",
        text: "look at the logs",
      });
      for (
        let i = 0;
        i < 100 && sent.at(-1)?.content !== "look at the logs";
        i++
      )
        await Bun.sleep(20);
      expect(sent.at(-1)).toEqual({
        content: "look at the logs",
        options: { deliverAs: "steer", expandPromptTemplates: true },
      });
      await handlers.get("message_start")!(
        {
          message: {
            role: "user",
            content: [{ type: "text", text: "look at the logs" }],
          },
        },
        ctx,
      );
      expect((await asked).ok).toBe(true);
      // Neither seen nor queued: reported to the kernel, never sent again.
      const lost = await control({
        method: "input",
        link_id: "link-b",
        text: "dropped",
      });
      expect(lost.ok).toBe(false);
      expect(sent.filter((s) => s.content === "dropped")).toHaveLength(1);
      // Received while pi works through a long tool call: queued for the running turn,
      // accepted at once though it enters the context only when the call ends.
      const waiting = control({
        method: "input",
        link_id: "link-b",
        text: "while the build runs",
      });
      for (
        let i = 0;
        i < 100 && sent.at(-1)?.content !== "while the build runs";
        i++
      )
        await Bun.sleep(20);
      await handlers.get("input")!(
        {
          type: "input",
          text: "while the build runs",
          source: "extension",
          streamingBehavior: "steer",
        },
        ctx,
      );
      expect((await waiting).ok).toBe(true);
      // Queued: it waits for the end of the turn, in pi's own follow-up queue.
      const queued = control({
        method: "input",
        link_id: "link-b",
        text: "then the docs",
        mode: "queue",
      });
      for (let i = 0; i < 100 && sent.at(-1)?.content !== "then the docs"; i++)
        await Bun.sleep(20);
      expect(sent.at(-1)!.options).toEqual({
        deliverAs: "followUp",
        expandPromptTemplates: true,
      });
      await handlers.get("message_start")!(
        { message: { role: "user", content: "then the docs" } },
        ctx,
      );
      expect((await queued).ok).toBe(true);
      // A skill enters the context expanded; an extension's command runs without a turn.
      const skill = control({
        method: "input",
        link_id: "link-b",
        text: "/skill:review the parser",
      });
      for (
        let i = 0;
        i < 100 && !sent.at(-1)?.content.startsWith("/skill");
        i++
      )
        await Bun.sleep(20);
      await handlers.get("message_start")!(
        { message: { role: "user", content: "Review instructions…" } },
        ctx,
      );
      expect((await skill).ok).toBe(true);
      expect(
        (
          await control({
            method: "input",
            link_id: "link-b",
            text: "/zerolux-chat status",
          })
        ).ok,
      ).toBe(true);
      // Images go with the words, as pi's own image content.
      const shot = join(root, "shot.png");
      await writeFile(shot, Buffer.from([1, 2, 3]));
      const pictured = control({
        method: "input",
        link_id: "link-b",
        text: "what is this?",
        images: [{ path: shot, media_type: "image/png" }],
      });
      for (
        let i = 0;
        i < 100 && sent.at(-1)?.content === "/zerolux-chat status";
        i++
      )
        await Bun.sleep(20);
      const content = [
        { type: "text", text: "what is this?" },
        { type: "image", data: "AQID", mimeType: "image/png" },
      ];
      expect(sent.at(-1)!.content).toEqual(content as unknown as string);
      await handlers.get("message_start")!(
        { message: { role: "user", content } },
        ctx,
      );
      expect((await pictured).ok).toBe(true);
      // A picture alone, which pi resizes and notes in the message: seen all the same.
      const before = sent.length;
      const alone = control({
        method: "input",
        link_id: "link-b",
        text: "",
        images: [{ path: shot, media_type: "image/png" }],
      });
      for (let i = 0; i < 100 && sent.length === before; i++)
        await Bun.sleep(20);
      await handlers.get("message_start")!(
        {
          message: {
            role: "user",
            content: [
              {
                type: "text",
                text: "[Image: original 2048x1536, displayed at 2000x1500. Multiply coordinates by 1.02 to map to original image.]",
              },
              { type: "image", data: "AQID", mimeType: "image/png" },
            ],
          },
        },
        ctx,
      );
      expect((await alone).ok).toBe(true);
      const offered = await control({ method: "commands", link_id: "link-b" });
      expect(offered.commands).toEqual([
        {
          name: "zerolux-chat",
          description: "ZeroLux chat",
          argument_hint: null,
          invoke: "/zerolux-chat",
        },
        {
          name: "skill:review",
          description: "Review a change",
          argument_hint: null,
          invoke: "/skill:review",
        },
      ]);
    } finally {
      await command?.handler("off", ctx);
      await handlers.get("session_shutdown")?.({}, ctx);
      if (agentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
      else process.env.PI_CODING_AGENT_DIR = agentDir;
      server.stop(true);
      await rm(root, { recursive: true, force: true });
    }
  },
  25000,
);

unixTest(
  "two workspaces stopping at once each end their own link: a Stop is never confirmed unapplied",
  async () => {
    const root = await mkdtemp(join(tmpdir(), "zpr-"));
    const workspace = await realpath(root),
      executable = join(root, "zerolux");
    // A's subscriber takes a moment to stop; B's Stop arrives meanwhile.
    await writeFile(
      executable,
      `#!/bin/sh
IFS= read -r init
case "$init" in *TOKEN_B*) name=b ;; *) name=a ;; esac
printf '{"type":"invalidate"}\\n'
while IFS= read -r line; do :; done
case "$name" in a) sleep 1 ;; esac
printf 'closed' > "${root}/$name-closed"
`,
      { mode: 0o700 },
    );
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const isB = request.headers.get("authorization") === "Bearer TOKEN_B";
        if (new URL(request.url).pathname === "/api/chat/inbox")
          return Response.json({
            session: {
              id: isB ? "link-b" : "link-a",
              actor_id: "pi",
              harness: "pi",
              native_session_id: "11111111-1111-4111-8111-111111111111",
              workspace,
              status: "connected",
            },
            workspace: isB
              ? { id: "ws-b", name: "B" }
              : { id: "ws-a", name: "A" },
            conversations: [],
            deliveries: [],
          });
        return Response.json({});
      },
    });
    const handlers = new Map<string, (event: any, ctx: any) => unknown>();
    let command!: { handler(args: string, ctx: unknown): Promise<void> };
    const ctx = {
      cwd: root,
      sessionManager: {
        getSessionId: () => "11111111-1111-4111-8111-111111111111",
        getSessionName: () => "fixture",
      },
      isIdle: () => true,
      hasPendingMessages: () => false,
      abort: () => {},
      ui: { setStatus() {}, notify() {} },
    };
    const agentDir = process.env.PI_CODING_AGENT_DIR;
    process.env.PI_CODING_AGENT_DIR = root;
    chatExtension({
      on: (name: string, handler: (event: any, ctx: any) => unknown) => {
        handlers.set(name, handler);
      },
      registerTool() {},
      getActiveTools: () => [],
      setActiveTools() {},
      registerCommand: (_: string, value: typeof command) => {
        command = value;
      },
      sendUserMessage() {},
      events: { on: () => () => {}, emit() {} },
    } as unknown as ExtensionAPI);
    const closed = (name: string) =>
      readFile(join(root, `${name}-closed`), "utf8").catch(() => null);
    try {
      await handlers.get("session_start")!({}, ctx);
      const registry = join(root, "zerolux-links");
      const record = JSON.parse(
        await readFile(join(registry, (await readdir(registry))[0]!), "utf8"),
      );
      const control = (body: Record<string, unknown>) =>
        rpc(record.endpoint, { nonce: record.nonce, ...body });
      const pair = (token: string, workspace_id: string) =>
        control({
          method: "pair",
          native_session_id: record.native_session_id,
          workspace,
          workspace_id,
          base_url: server.url.origin,
          token,
          executable,
        });
      const linkA = await pair("TOKEN_A", "ws-a");
      const linkB = await pair("TOKEN_B", "ws-b");
      expect(linkA.ok && linkB.ok).toBe(true);
      const stopA = control({ method: "stop", link_id: linkA.link_id });
      await Bun.sleep(100); // A is still closing its subscriber.
      const stopB = control({ method: "stop", link_id: linkB.link_id });
      expect((await stopB).ok).toBe(true);
      // B's Stop was confirmed: B's link is really over, not left paired behind A's.
      expect(await closed("b")).toBe("closed");
      expect((await stopA).ok).toBe(true);
      expect(await closed("a")).toBe("closed");
      expect((await control({ method: "describe" })).paired).toBe(false);
    } finally {
      await command?.handler("off", ctx);
      await handlers.get("session_shutdown")?.({}, ctx);
      if (agentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
      else process.env.PI_CODING_AGENT_DIR = agentDir;
      server.stop(true);
      await rm(root, { recursive: true, force: true });
    }
  },
  15000,
);

test("the project's compaction threshold applies to either bridge load order, not to manual or overflow recovery", () => {
  for (const projectFirst of [true, false]) {
    const hooks = new Map<string, (event: unknown, ctx: unknown) => unknown>();
    const bus = new Map<string, (value: unknown) => void>();
    const pi = {
      events: {
        on: (key: string, f: (v: unknown) => void) => {
          bus.set(key, f);
          return () => bus.delete(key);
        },
        emit: (key: string, v: unknown) => bus.get(key)?.(v),
      },
      on: (key: string, f: (event: unknown, ctx: unknown) => unknown) =>
        hooks.set(key, f),
      registerCommand() {},
      registerTool() {},
      getActiveTools: () => [],
      setActiveTools() {},
    } as unknown as ExtensionAPI;
    const project = { autoCompactFrom: 0.96 };
    chatExtension(pi, projectFirst ? project : undefined);
    chatExtension(pi, projectFirst ? undefined : project);
    const before = hooks.get("session_before_compact")!;
    for (const window of [200_000, 1_000_000]) {
      const ctx = { getContextUsage: () => ({ contextWindow: window }) };
      const proposal = (reason: string, tokensBefore: number) =>
        before({ reason, preparation: { tokensBefore } }, ctx);
      expect(proposal("threshold", window * 0.96 - 1)).toEqual({
        cancel: true,
      });
      expect(proposal("threshold", window * 0.96)).toBeUndefined();
      expect(proposal("threshold", window)).toBeUndefined();
      expect(proposal("manual", 2000)).toBeUndefined();
      expect(proposal("overflow", 2000)).toBeUndefined();
    }
  }
});

test("a failed compaction is kept in the session's record; a cancelled one is not", () => {
  const handlers = new Map<string, (event: any) => unknown>();
  const entries: [string, unknown][] = [];
  chatExtension({
    on: (name: string, handler: (event: any) => unknown) => {
      handlers.set(name, handler);
    },
    registerTool() {},
    getActiveTools: () => [],
    setActiveTools() {},
    registerCommand() {},
    sendUserMessage() {},
    appendEntry: (type: string, data: unknown) => entries.push([type, data]),
    events: { on: () => () => {}, emit() {} },
  } as unknown as ExtensionAPI);
  const failed = handlers.get("session_compact_failed")!;
  failed({
    reason: "overflow",
    errorMessage: "Context overflow recovery failed: token cap",
    aborted: false,
  });
  failed({ reason: "manual", aborted: true });
  expect(entries).toEqual([
    [
      "zerolux-compaction-failed",
      {
        error: "Context overflow recovery failed: token cap",
        reason: "overflow",
      },
    ],
  ]);
});

unixTest(
  "a session without an agent puts the chat tools away, and what it produces streams to ZeroLux",
  async () => {
    const root = await mkdtemp(join(tmpdir(), "zpl-"));
    const workspace = await realpath(root),
      executable = join(root, "zerolux");
    await writeFile(
      executable,
      `#!/bin/sh
IFS= read -r init
printf '{"type":"invalidate"}\\n'
while IFS= read -r line; do :; done
`,
      { mode: 0o700 },
    );
    const live: unknown[] = [];
    const entries: [string, unknown][] = [];
    const compactions: unknown[] = [];
    const sent: unknown[][] = [];
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const path = new URL(request.url).pathname;
        if (path === "/api/chat/inbox")
          return Response.json({
            session: {
              id: "own",
              actor_id: null,
              harness: "pi",
              native_session_id: "11111111-1111-4111-8111-111111111111",
              workspace,
              status: "connected",
            },
            workspace: { id: "ws", name: "W" },
            conversations: [],
            deliveries: [],
          });
        if (path === "/api/chat/sessions/own/live")
          live.push(
            ...((await request.json()) as { changes: unknown[] }).changes,
          );
        return Response.json({});
      },
    });
    const handlers = new Map<string, (event: any, ctx: any) => unknown>();
    let command!: { handler(args: string, ctx: unknown): Promise<void> };
    let busy = false;
    let active = [
      "read",
      "bash",
      "zerolux_send",
      "zerolux_thread",
      "zerolux_close_thread",
    ];
    const ctx = {
      cwd: root,
      sessionManager: {
        getSessionId: () => "11111111-1111-4111-8111-111111111111",
        getSessionName: () => "fixture",
        getEntries: () => [
          {
            type: "message",
            message: {
              role: "assistant",
              usage: { totalTokens: 1_500, cost: { total: 0.02 } },
            },
          },
        ],
      },
      isIdle: () => !busy,
      hasPendingMessages: () => busy,
      getContextUsage: () => ({
        tokens: 42_000,
        contextWindow: 200_000,
        percent: 21,
      }),
      abort() {},
      compact: (options: unknown) => compactions.push(options),
      ui: { setStatus() {}, notify() {} },
    };
    const agentDir = process.env.PI_CODING_AGENT_DIR;
    process.env.PI_CODING_AGENT_DIR = root;
    chatExtension({
      on: (name: string, handler: (event: any, ctx: any) => unknown) => {
        handlers.set(name, handler);
      },
      registerTool() {},
      getActiveTools: () => active,
      setActiveTools: (tools: string[]) => {
        active = tools;
      },
      registerCommand: (_: string, value: typeof command) => {
        command = value;
      },
      sendUserMessage: (text: string, options?: object) =>
        sent.push([text, options]),
      appendEntry: (type: string, data: unknown) => entries.push([type, data]),
      events: { on: () => () => {}, emit() {} },
    } as unknown as ExtensionAPI);
    try {
      await handlers.get("session_start")!({}, ctx);
      const registry = join(root, "zerolux-links");
      const record = JSON.parse(
        await readFile(join(registry, (await readdir(registry))[0]!), "utf8"),
      );
      const paired = await rpc(record.endpoint, {
        nonce: record.nonce,
        method: "pair",
        native_session_id: record.native_session_id,
        workspace,
        workspace_id: "ws",
        base_url: server.url.origin,
        token: "TOKEN",
        executable,
      });
      expect(paired.ok).toBe(true);
      // Linked, it says what its queue holds of the owner's, then how full its context is.
      for (let i = 0; i < 100 && live.length < 2; i++) await Bun.sleep(20);
      expect(live.shift()).toEqual({ type: "queue", items: [] });
      expect(live.shift()).toMatchObject({
        type: "usage",
        context_tokens: 42000,
        context_window: 200000,
      });
      expect(active).toEqual(["read", "bash"]);
      const update = (assistantMessageEvent: unknown) =>
        handlers.get("message_update")!({ assistantMessageEvent }, ctx);
      await update({ type: "start" });
      await update({ type: "thinking_delta", contentIndex: 0, delta: "Hmm" });
      await update({ type: "thinking_end", contentIndex: 0, content: "Hmm" });
      const output = (text: string) =>
        handlers.get("tool_execution_update")!(
          {
            toolCallId: "call",
            toolName: "bash",
            args: { command: "ls" },
            partialResult: { content: [{ type: "text", text }] },
          },
          ctx,
        );
      await output("one\n");
      await output("one\ntwo\n");
      await output("two\n"); // pi keeps the end of long output: shown whole.
      await handlers.get("tool_execution_end")!({ toolCallId: "call" }, ctx);
      await handlers.get("agent_settled")!({}, ctx);
      for (let i = 0; i < 100 && live.length < 7; i++) await Bun.sleep(20);
      const item = (live[0] as { item: string }).item;
      expect(live).toEqual([
        { type: "append", item, kind: "thinking", text: "Hmm" },
        { type: "done", item },
        // Whose output it is comes with it, through what replaced it before it went.
        {
          type: "set",
          item: "call",
          kind: "output",
          text: "two\n",
          tool: { name: "bash", input: { command: "ls" } },
        },
        { type: "done", item: "call" },
        { type: "clear" },
        {
          type: "usage",
          context_tokens: 42_000,
          context_window: 200_000,
          total_tokens: 1_500,
          cost_usd: 0.02,
        },
        // The first settle clears what an earlier load left reported.
        { type: "queue", items: [] },
      ]);
      // An input waiting in pi's queue shows as waiting until it enters the context.
      busy = true;
      const queued = await rpc(record.endpoint, {
        nonce: record.nonce,
        method: "input",
        link_id: "own",
        text: "then the docs",
        mode: "queue",
      });
      expect(queued.ok).toBe(true);
      for (let i = 0; i < 100 && live.length < 8; i++) await Bun.sleep(20);
      expect(live[7]).toMatchObject({
        type: "queue",
        items: [{ text: "then the docs" }],
      });
      await handlers.get("message_start")!(
        { message: { role: "user", content: "then the docs" } },
        ctx,
      );
      for (let i = 0; i < 100 && live.length < 9; i++) await Bun.sleep(20);
      expect(live[8]).toEqual({ type: "queue", items: [] });
      // Inputs pi joins into one message, as after an interrupt, all leave the queue.
      for (const text of ["first", "second"])
        await rpc(record.endpoint, {
          nonce: record.nonce,
          method: "input",
          link_id: "own",
          text,
          mode: "queue",
        });
      for (let i = 0; i < 100 && live.length < 11; i++) await Bun.sleep(20);
      expect((live[10] as { items: unknown[] }).items).toHaveLength(2);
      busy = false;
      await handlers.get("message_start")!(
        { message: { role: "user", content: "first\n\nsecond" } },
        ctx,
      );
      for (let i = 0; i < 100 && live.length < 12; i++) await Bun.sleep(20);
      expect(live[11]).toEqual({ type: "queue", items: [] });
      // The owner's compaction stays in the record; any compaction shows while it runs.
      const compacting = await rpc(record.endpoint, {
        nonce: record.nonce,
        method: "compact",
        link_id: "own",
        instructions: "keep the plan",
      });
      expect(compacting.ok).toBe(true);
      expect(entries).toEqual([
        ["zerolux-compaction-requested", { instructions: "keep the plan" }],
      ]);
      expect(compactions).toEqual([{ customInstructions: "keep the plan" }]);
      const compaction = (name: string, event: object = {}) =>
        handlers.get(name)!(event, ctx);
      await compaction("session_before_compact", { reason: "manual" });
      await compaction("session_compact");
      await compaction("session_before_compact", { reason: "threshold" });
      await compaction("session_compact_failed", {
        reason: "threshold",
        errorMessage: "Auto-compaction failed: token cap",
        aborted: false,
      });
      for (let i = 0; i < 100 && live.length < 17; i++) await Bun.sleep(20);
      expect(live.slice(12)).toEqual([
        { type: "compacting", active: true },
        { type: "compacting", active: false },
        expect.objectContaining({ type: "usage", context_tokens: 42000 }),
        { type: "compacting", active: true },
        { type: "compacting", active: false },
      ]);
      // pi's own reload, asked by its person: a command in the record, never words to its model.
      sent.length = 0;
      const reloading = await rpc(record.endpoint, {
        nonce: record.nonce,
        method: "reload",
        link_id: "own",
      });
      expect(reloading.ok).toBe(true);
      expect(entries.at(-1)).toEqual(["zerolux-command", { text: "/reload" }]);
      expect(sent).toEqual([
        ["/zerolux-chat reload", { expandPromptTemplates: true }],
      ]);
      const unlinked = await rpc(record.endpoint, {
        nonce: record.nonce,
        method: "reload",
        link_id: "other",
      });
      expect(unlinked.ok).toBe(false);
    } finally {
      await command?.handler("off", ctx);
      await handlers.get("session_shutdown")?.({}, ctx);
      if (agentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
      else process.env.PI_CODING_AGENT_DIR = agentDir;
      server.stop(true);
      await rm(root, { recursive: true, force: true });
    }
  },
  15000,
);

unixTest(
  "a turn that ends with input still in pi's queue starts the turn that reads it, once",
  async () => {
    const root = await mkdtemp(join(tmpdir(), "zpl-"));
    const workspace = await realpath(root),
      executable = join(root, "zerolux");
    await writeFile(
      executable,
      `#!/bin/sh
IFS= read -r init
printf '{"type":"invalidate"}\\n'
while IFS= read -r line; do :; done
`,
      { mode: 0o700 },
    );
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        if (new URL(request.url).pathname === "/api/chat/inbox")
          return Response.json({
            session: {
              id: "own",
              actor_id: null,
              harness: "pi",
              native_session_id: "11111111-1111-4111-8111-111111111111",
              workspace,
              status: "connected",
            },
            workspace: { id: "ws", name: "W" },
            conversations: [],
            deliveries: [],
          });
        return Response.json({});
      },
    });
    const handlers = new Map<string, (event: any, ctx: any) => unknown>();
    let command!: { handler(args: string, ctx: unknown): Promise<void> };
    // pi as its extensions see it: at work or not, and whether its queue holds anything.
    let idle = true;
    let pending = false;
    let byHand = false;
    // The moment a turn closes: pi says it is at rest, and still queues what it is sent.
    let closing = false;
    const started: unknown[] = [];
    const typed: unknown[] = [];
    const settle = (aborted: boolean) =>
      handlers.get("agent_settled")!({ aborted }, ctx);
    const ctx = {
      cwd: root,
      sessionManager: {
        getSessionId: () => "11111111-1111-4111-8111-111111111111",
        getSessionName: () => "fixture",
        getEntries: () => [],
      },
      isIdle: () => idle,
      hasPendingMessages: () => pending,
      getContextUsage: () => undefined,
      // A stopped turn ends a moment later and leaves pi's queue as it was; `byHand`, it
      // ends when the test says.
      abort() {
        if (byHand) return;
        setTimeout(() => {
          idle = true;
          void settle(true);
        }, 10);
      },
      ui: { setStatus() {}, notify() {} },
    };
    const agentDir = process.env.PI_CODING_AGENT_DIR;
    process.env.PI_CODING_AGENT_DIR = root;
    chatExtension({
      on: (name: string, handler: (event: any, ctx: any) => unknown) => {
        handlers.set(name, handler);
      },
      registerTool() {},
      getActiveTools: () => [],
      setActiveTools() {},
      getCommands: () => [],
      registerCommand: (_: string, value: typeof command) => {
        command = value;
      },
      // A turn starts with what is sent to a pi at rest, and takes its queue with it.
      sendMessage(message: unknown, options: { triggerTurn?: boolean }) {
        started.push({ message, options });
        if (options.triggerTurn) idle = false;
      },
      sendUserMessage(content: unknown) {
        typed.push(content);
        if (idle && !closing) {
          idle = false;
          pending = false;
          void handlers.get("message_start")!(
            { message: { role: "user", content } },
            ctx,
          );
        } else pending = true;
      },
      appendEntry() {},
      events: { on: () => () => {}, emit() {} },
    } as unknown as ExtensionAPI);
    try {
      await handlers.get("session_start")!({}, ctx);
      const registry = join(root, "zerolux-links");
      const record = JSON.parse(
        await readFile(join(registry, (await readdir(registry))[0]!), "utf8"),
      );
      const ask = (method: string, more: object = {}) =>
        rpc(record.endpoint, {
          nonce: record.nonce,
          method,
          link_id: "own",
          ...more,
        });
      const paired = await rpc(record.endpoint, {
        nonce: record.nonce,
        method: "pair",
        native_session_id: record.native_session_id,
        workspace,
        workspace_id: "ws",
        base_url: server.url.origin,
        token: "TOKEN",
        executable,
      });
      expect(paired.ok).toBe(true);
      await settle(false);
      expect(started).toEqual([]);

      // Sent into a running turn, it waits in pi's queue; then the turn is stopped.
      idle = false;
      expect(
        (await ask("input", { text: "into this turn", mode: "steer" })).ok,
      ).toBe(true);
      expect(pending).toBe(true);
      expect(await ask("interrupt")).toMatchObject({ interrupted: true });
      for (let i = 0; i < 100 && !started.length; i++) await Bun.sleep(20);
      expect(started).toHaveLength(1);
      expect(started[0]).toMatchObject({ options: { triggerTurn: true } });

      // That turn fails and leaves the queue as it was: no other is started for it.
      idle = true;
      await settle(false);
      await Bun.sleep(100);
      expect(started).toHaveLength(1);

      // Read at last, in a turn something else started; the next one left waiting is
      // carried on again.
      pending = false;
      await handlers.get("message_start")!(
        { message: { role: "user", content: "into this turn" } },
        ctx,
      );
      await settle(false);
      idle = false;
      await ask("input", { text: "and this", mode: "steer" });
      idle = true;
      await settle(true);
      expect(started).toHaveLength(2);

      // Stopped for an input of its own, that input starts the next turn, which takes
      // the queue with it: nothing else does.
      pending = false;
      idle = true;
      await settle(false);
      idle = false;
      await ask("input", { text: "one more", mode: "steer" });
      expect(pending).toBe(true);
      const before = typed.length;
      expect(
        (await ask("input", { text: "stop and read this", mode: "interrupt" }))
          .ok,
      ).toBe(true);
      expect(typed.slice(before)).toEqual(["stop and read this"]);
      expect(started).toHaveLength(2);

      // While a tool runs, pi takes what waits into the turn even as it is stopped, and
      // ends it before any model reads it: read so, the input gets the turn that answers
      // it, once.
      byHand = true;
      pending = false;
      idle = true;
      await settle(false);
      idle = false;
      await ask("input", { text: "while a tool runs", mode: "steer" });
      expect(await ask("interrupt")).toMatchObject({ interrupted: true });
      pending = false;
      await handlers.get("message_start")!(
        { message: { role: "user", content: "while a tool runs" } },
        ctx,
      );
      idle = true;
      await settle(true);
      expect(started).toHaveLength(3);
      expect(started[2]).toMatchObject({ options: { triggerTurn: true } });
      idle = true;
      await settle(false);
      expect(started).toHaveLength(3);

      // Read before the turn was asked to stop, a model was reading it when it stopped:
      // stopped is stopped, and nothing starts again.
      idle = false;
      await ask("input", { text: "read, then stopped", mode: "steer" });
      pending = false;
      await handlers.get("message_start")!(
        { message: { role: "user", content: "read, then stopped" } },
        ctx,
      );
      expect(await ask("interrupt")).toMatchObject({ interrupted: true });
      idle = true;
      await settle(true);
      expect(started).toHaveLength(3);

      // An input that reaches pi as its turn closes, after pi settled with nothing waiting:
      // pi queues it with no turn left to read it. At rest with words waiting, the turn that
      // reads them is started all the same, a moment later, and once.
      pending = false;
      idle = true;
      await settle(false);
      expect(started).toHaveLength(3);
      closing = true;
      await ask("input", { text: "as the turn closed", mode: "steer" });
      closing = false;
      expect(pending).toBe(true);
      for (let i = 0; i < 100 && started.length < 4; i++) await Bun.sleep(20);
      expect(started).toHaveLength(4);
      expect(started[3]).toMatchObject({ options: { triggerTurn: true } });
      // Left there by that turn too, it starts no other.
      idle = true;
      await settle(false);
      await Bun.sleep(700);
      expect(started).toHaveLength(4);
    } finally {
      await command?.handler("off", ctx);
      await handlers.get("session_shutdown")?.({}, ctx);
      if (agentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
      else process.env.PI_CODING_AGENT_DIR = agentDir;
      server.stop(true);
      await rm(root, { recursive: true, force: true });
    }
  },
  15000,
);

unixTest(
  "what pi takes into its queue is held under ZeroLux's id, known to an extension loaded again, and noted in the record once read",
  async () => {
    const root = await mkdtemp(join(tmpdir(), "zph-"));
    const workspace = await realpath(root),
      executable = join(root, "zerolux");
    await writeFile(
      executable,
      `#!/bin/sh
IFS= read -r init
printf '{"type":"invalidate"}\\n'
while IFS= read -r line; do :; done
`,
      { mode: 0o700 },
    );
    // What ZeroLux is told of pi's queue, each time it is.
    const queues: unknown[] = [];
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const path = new URL(request.url).pathname;
        if (path === "/api/chat/inbox")
          return Response.json({
            session: {
              id: "own",
              actor_id: null,
              harness: "pi",
              native_session_id: "22222222-2222-4222-8222-222222222222",
              workspace,
              status: "connected",
            },
            workspace: { id: "ws", name: "W" },
            conversations: [],
            deliveries: [],
          });
        if (path === "/api/chat/sessions/own/live") {
          const { changes } = (await request.json()) as {
            changes: { type: string; items?: unknown }[];
          };
          for (const change of changes)
            if (change.type === "queue") queues.push(change.items);
        }
        return Response.json({});
      },
    });
    // pi as its extensions see it: one process, whose queue outlives its extensions.
    let idle = true;
    let pending = false;
    const noted: { type: string; data: unknown }[] = [];
    const ctx = {
      cwd: root,
      sessionManager: {
        getSessionId: () => "22222222-2222-4222-8222-222222222222",
        getSessionName: () => "fixture",
        getEntries: () => [],
      },
      isIdle: () => idle,
      hasPendingMessages: () => pending,
      getContextUsage: () => undefined,
      abort() {},
      ui: { setStatus() {}, notify() {} },
    };
    const load = () => {
      const handlers = new Map<string, (event: any, ctx: any) => unknown>();
      let command!: { handler(args: string, ctx: unknown): Promise<void> };
      chatExtension({
        on: (name: string, handler: (event: any, ctx: any) => unknown) => {
          handlers.set(name, handler);
        },
        registerTool() {},
        getActiveTools: () => [],
        setActiveTools() {},
        getCommands: () => [],
        registerCommand: (_: string, value: typeof command) => {
          command = value;
        },
        sendMessage() {},
        sendUserMessage() {
          if (!idle) pending = true;
        },
        appendEntry(type: string, data: unknown) {
          noted.push({ type, data });
        },
        events: { on: () => () => {}, emit() {} },
      } as unknown as ExtensionAPI);
      return {
        handlers,
        off: async () => {
          await command?.handler("off", ctx);
          await handlers.get("session_shutdown")?.({}, ctx);
        },
      };
    };
    const pair = async () => {
      const registry = join(root, "zerolux-links");
      const record = JSON.parse(
        await readFile(join(registry, (await readdir(registry))[0]!), "utf8"),
      );
      const ask = (method: string, more: object = {}) =>
        rpc(record.endpoint, {
          nonce: record.nonce,
          method,
          link_id: "own",
          ...more,
        });
      const paired = await rpc(record.endpoint, {
        nonce: record.nonce,
        method: "pair",
        native_session_id: record.native_session_id,
        workspace,
        workspace_id: "ws",
        base_url: server.url.origin,
        token: "TOKEN",
        executable,
      });
      expect(paired.ok).toBe(true);
      return ask;
    };
    const told = async (items: unknown) => {
      for (let i = 0; i < 100; i++) {
        if (JSON.stringify(queues.at(-1)) === JSON.stringify(items)) return;
        await Bun.sleep(20);
      }
      expect(queues.at(-1)).toEqual(items);
    };
    const agentDir = process.env.PI_CODING_AGENT_DIR;
    process.env.PI_CODING_AGENT_DIR = root;
    let loaded = load();
    try {
      await loaded.handlers.get("session_start")!({}, ctx);
      let ask = await pair();
      // Linked, it says what its queue holds: nothing.
      await told([]);

      // Sent into a running turn: held, under the id ZeroLux keeps it by.
      idle = false;
      expect(
        await ask("input", {
          text: "into this turn",
          mode: "steer",
          ids: ["kept-1", "kept-1b"],
        }),
      ).toMatchObject({ ok: true, held: true });
      await told([{ id: "kept-1", text: "into this turn" }]);
      expect(noted).toEqual([]);

      // pi loads its extensions again: its queue is as it was, and so is what is said of it.
      await loaded.off();
      queues.length = 0;
      loaded = load();
      await loaded.handlers.get("session_start")!({}, ctx);
      ask = await pair();
      await told([{ id: "kept-1", text: "into this turn" }]);

      // pi reads it: as its record takes the message, the record says which inputs it is.
      pending = false;
      const message = { role: "user", content: "into this turn" };
      await loaded.handlers.get("message_start")!({ message }, ctx);
      expect(noted).toEqual([]);
      await loaded.handlers.get("message_end")!({ message }, ctx);
      expect(noted).toEqual([
        { type: "zerolux-input", data: { ids: ["kept-1", "kept-1b"] } },
      ]);
      await told([]);

      // Taken at once by a pi at rest, it is not held; the record says it was read too.
      idle = true;
      const taken = ask("input", {
        text: "at rest",
        mode: "steer",
        ids: ["kept-2"],
      });
      await Bun.sleep(100);
      const next = { role: "user", content: "at rest" };
      await loaded.handlers.get("message_start")!({ message: next }, ctx);
      await loaded.handlers.get("message_end")!({ message: next }, ctx);
      // Said either way: that it says so tells ZeroLux the record will name the input.
      expect(await taken).toMatchObject({ ok: true, held: false });
      expect(noted.at(-1)).toEqual({
        type: "zerolux-input",
        data: { ids: ["kept-2"] },
      });
      // Another assistant's or tool's message says nothing of inputs.
      await loaded.handlers.get("message_end")!(
        { message: { role: "assistant", content: [] } },
        ctx,
      );
      expect(noted).toHaveLength(2);
    } finally {
      await loaded.off();
      if (agentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
      else process.env.PI_CODING_AGENT_DIR = agentDir;
      server.stop(true);
      await rm(root, { recursive: true, force: true });
    }
  },
  20000,
);

unixTest(
  "what pi reads before its session's file is written is held, known to an extension loaded again, until the file has it",
  async () => {
    const root = await mkdtemp(join(tmpdir(), "zpw-"));
    const workspace = await realpath(root),
      executable = join(root, "zerolux"),
      file = join(root, "session.jsonl");
    await writeFile(
      executable,
      `#!/bin/sh
IFS= read -r init
printf '{"type":"invalidate"}\\n'
while IFS= read -r line; do :; done
`,
      { mode: 0o700 },
    );
    // What ZeroLux is told of pi's queue, each time it is.
    const queues: unknown[] = [];
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const path = new URL(request.url).pathname;
        if (path === "/api/chat/inbox")
          return Response.json({
            session: {
              id: "own",
              actor_id: null,
              harness: "pi",
              native_session_id: "33333333-3333-4333-8333-333333333333",
              workspace,
              status: "connected",
            },
            workspace: { id: "ws", name: "W" },
            conversations: [],
            deliveries: [],
          });
        if (path === "/api/chat/sessions/own/live") {
          const { changes } = (await request.json()) as {
            changes: { type: string }[];
          };
          for (const change of changes)
            if (change.type === "queue") {
              const { type: _, ...said } = change;
              queues.push(said);
            }
        }
        return Response.json({});
      },
    });
    // A pi that began this session on its own: it writes its file with its first answer.
    let idle = true;
    let pending = false;
    const noted: { type: string; data: unknown }[] = [];
    const ctx = {
      cwd: root,
      sessionManager: {
        getSessionId: () => "33333333-3333-4333-8333-333333333333",
        getSessionName: () => "fixture",
        getSessionFile: () => file,
        getEntries: () => [],
      },
      isIdle: () => idle,
      hasPendingMessages: () => pending,
      getContextUsage: () => undefined,
      abort() {},
      ui: { setStatus() {}, notify() {} },
    };
    const load = () => {
      const handlers = new Map<string, (event: any, ctx: any) => unknown>();
      let command!: { handler(args: string, ctx: unknown): Promise<void> };
      chatExtension({
        on: (name: string, handler: (event: any, ctx: any) => unknown) => {
          handlers.set(name, handler);
        },
        registerTool() {},
        getActiveTools: () => [],
        setActiveTools() {},
        getCommands: () => [],
        registerCommand: (_: string, value: typeof command) => {
          command = value;
        },
        sendMessage() {},
        sendUserMessage() {
          if (!idle) pending = true;
        },
        appendEntry(type: string, data: unknown) {
          noted.push({ type, data });
        },
        events: { on: () => () => {}, emit() {} },
      } as unknown as ExtensionAPI);
      return {
        handlers,
        off: async () => {
          await command?.handler("off", ctx);
          await handlers.get("session_shutdown")?.({}, ctx);
        },
      };
    };
    const pair = async () => {
      const registry = join(root, "zerolux-links");
      const record = JSON.parse(
        await readFile(join(registry, (await readdir(registry))[0]!), "utf8"),
      );
      const paired = await rpc(record.endpoint, {
        nonce: record.nonce,
        method: "pair",
        native_session_id: record.native_session_id,
        workspace,
        workspace_id: "ws",
        base_url: server.url.origin,
        token: "TOKEN",
        executable,
      });
      expect(paired.ok).toBe(true);
      return (method: string, more: object = {}) =>
        rpc(record.endpoint, {
          nonce: record.nonce,
          method,
          link_id: "own",
          ...more,
        });
    };
    const told = async (said: unknown) => {
      for (let i = 0; i < 100; i++) {
        if (JSON.stringify(queues.at(-1)) === JSON.stringify(said)) return;
        await Bun.sleep(20);
      }
      expect(queues.at(-1)).toEqual(said);
    };
    const agentDir = process.env.PI_CODING_AGENT_DIR;
    process.env.PI_CODING_AGENT_DIR = root;
    let loaded = load();
    try {
      await loaded.handlers.get("session_start")!({}, ctx);
      let ask = await pair();
      await told({ items: [] });

      // Taken at once by a pi at rest, it is in pi's memory alone: held, and said so.
      const taken = ask("input", { text: "first", mode: "steer", ids: ["k1"] });
      await Bun.sleep(100);
      idle = false;
      const message = { role: "user", content: "first" };
      await loaded.handlers.get("message_start")!({ message }, ctx);
      await loaded.handlers.get("message_end")!({ message }, ctx);
      expect(await taken).toMatchObject({ ok: true, held: true });
      await told({ items: [], reading: ["k1"] });
      expect(noted).toEqual([{ type: "zerolux-input", data: { ids: ["k1"] } }]);

      // Sent while it works and left in its queue when its turn settles: read, unwritten.
      const queued = await ask("input", {
        text: "second",
        mode: "steer",
        ids: ["k2"],
      });
      expect(queued).toMatchObject({ ok: true, held: true });
      await told({ items: [{ id: "k2", text: "second" }], reading: ["k1"] });
      pending = false;
      await loaded.handlers.get("agent_settled")!({}, ctx);
      await told({ items: [], reading: ["k1", "k2"] });

      // pi loads its extensions again: what it read is still unwritten, and said so.
      await loaded.off();
      queues.length = 0;
      loaded = load();
      await loaded.handlers.get("session_start")!({}, ctx);
      ask = await pair();
      await told({ items: [], reading: ["k1", "k2"] });

      // A turn ends with nothing written yet: nothing changes.
      await loaded.handlers.get("turn_end")!({}, ctx);
      await Bun.sleep(100);
      expect(queues.at(-1)).toEqual({ items: [], reading: ["k1", "k2"] });
      // pi writes its file with its answer: the record has them, none waits any longer.
      await writeFile(file, "{}\n");
      await loaded.handlers.get("turn_end")!({}, ctx);
      await told({ items: [] });

      // With its file written, what it takes at once is in its record: not held.
      idle = true;
      const next = ask("input", { text: "third", mode: "steer", ids: ["k3"] });
      await Bun.sleep(100);
      const third = { role: "user", content: "third" };
      await loaded.handlers.get("message_start")!({ message: third }, ctx);
      await loaded.handlers.get("message_end")!({ message: third }, ctx);
      expect(await next).toMatchObject({ ok: true, held: false });
    } finally {
      await loaded.off();
      if (agentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
      else process.env.PI_CODING_AGENT_DIR = agentDir;
      server.stop(true);
      await rm(root, { recursive: true, force: true });
    }
  },
  20000,
);

unixTest(
  "an update of the integration that waits for pi to be idle holds no chat message meanwhile",
  async () => {
    const root = await mkdtemp(join(tmpdir(), "zpu-"));
    const workspace = await realpath(root),
      executable = join(root, "zerolux"),
      poke = join(root, "poke");
    // The subscriber says the chat changed as it joins, and each time the fixture asks,
    // until its input ends.
    await writeFile(
      executable,
      `#!/bin/sh
IFS= read -r init
printf '{"type":"invalidate"}\\n'
(while :; do
  if [ -f "${poke}" ]; then rm "${poke}"; printf '{"type":"invalidate"}\\n'; fi
  sleep 0.05
done) &
asked=$!
while IFS= read -r line; do :; done
kill $asked
`,
      { mode: 0o700 },
    );
    const native = "11111111-1111-4111-8111-111111111111";
    const message = {
      id: "m1",
      conversation_id: "chat",
      author_id: "owner",
      text: "are you there",
      seq: 1,
    };
    let waiting = false;
    let claimed = false;
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const path = new URL(request.url).pathname;
        if (path === "/api/chat/inbox")
          return Response.json({
            session: {
              id: "link",
              actor_id: "pi",
              harness: "pi",
              native_session_id: native,
              workspace,
              status: "connected",
            },
            workspace: { id: "ws", name: "W" },
            conversations: [
              {
                id: "chat",
                kind: "direct",
                title: "Chat",
                paused: false,
                members: [
                  {
                    actor_id: "owner",
                    name: "Owner",
                    kind: "human",
                    session_id: null,
                  },
                  {
                    actor_id: "pi",
                    name: "pi",
                    kind: "agent",
                    session_id: "link",
                  },
                ],
              },
            ],
            deliveries:
              waiting && !claimed
                ? [{ id: "d1", session_id: "link", status: "stored", message }]
                : [],
          });
        if (path === "/api/chat/deliveries/d1/dispatch") {
          claimed = true;
          return Response.json({
            delivery: {
              id: "d1",
              session_id: "link",
              status: "uncertain",
              message,
            },
            message,
          });
        }
        return Response.json({});
      },
    });
    const handlers = new Map<string, (event: any, ctx: any) => unknown>();
    let command!: { handler(args: string, ctx: unknown): Promise<void> };
    let busy = false;
    let reloads = 0;
    const sent: [string, unknown][] = [];
    const ctx = {
      cwd: root,
      sessionManager: {
        getSessionId: () => native,
        getSessionName: () => "fixture",
        getEntries: () => [],
      },
      isIdle: () => !busy,
      hasPendingMessages: () => false,
      getContextUsage: () => undefined,
      waitForIdle: async () => {
        while (busy) await Bun.sleep(10);
      },
      reload: async () => {
        reloads++;
      },
      abort() {},
      ui: { setStatus() {}, notify() {} },
    };
    // What is installed is not what this pi loaded: an update is there to take.
    const installed = "b".repeat(64);
    const agentDir = process.env.PI_CODING_AGENT_DIR;
    process.env.PI_CODING_AGENT_DIR = root;
    chatExtension(
      {
        on: (name: string, handler: (event: any, ctx: any) => unknown) => {
          handlers.set(name, handler);
        },
        registerTool() {},
        getActiveTools: () => [],
        setActiveTools() {},
        registerCommand: (_: string, value: typeof command) => {
          command = value;
        },
        sendUserMessage: (content: string, options: unknown) => {
          sent.push([content, options]);
        },
        appendEntry() {},
        events: { on: () => () => {}, emit() {} },
      } as unknown as ExtensionAPI,
      undefined,
      { revision: "a".repeat(64), current: () => installed },
    );
    const until = async (what: () => boolean) => {
      for (let i = 0; i < 250 && !what(); i++) await Bun.sleep(20);
      return what();
    };
    try {
      await handlers.get("session_start")!({}, ctx);
      const registry = join(root, "zerolux-links");
      const record = JSON.parse(
        await readFile(join(registry, (await readdir(registry))[0]!), "utf8"),
      );
      const call = (body: object) =>
        rpc(record.endpoint, { nonce: record.nonce, ...body });
      const paired = await call({
        method: "pair",
        native_session_id: record.native_session_id,
        workspace,
        workspace_id: "ws",
        base_url: server.url.origin,
        token: "TOKEN",
        executable,
      });
      expect(paired.ok).toBe(true);

      // pi works, and the kernel asks it to take the update: that waits for pi.
      busy = true;
      await handlers.get("agent_start")!({}, ctx);
      const asked = await call({
        method: "update",
        link_id: "link",
        revision: installed,
      });
      expect(asked.pending).toBe(true);
      expect(reloads).toBe(0);

      // What is written to it meanwhile joins its turn, as without an update.
      waiting = true;
      await writeFile(poke, "");
      expect(await until(() => sent.length > 0)).toBe(true);
      expect(sent[0]![0]).toContain(message.text);
      expect(sent[0]![1]).toEqual({ deliverAs: "steer" });
      expect(reloads).toBe(0);

      // pi takes it into its turn, which then ends: idle, it reloads its extension by itself.
      await handlers.get("message_start")!(
        { message: { role: "user", content: sent[0]![0] } },
        ctx,
      );
      busy = false;
      await handlers.get("agent_settled")!({}, ctx);
      expect(await until(() => sent.length > 1)).toBe(true);
      const [reload] = sent[1]!;
      expect(reload.startsWith("/zerolux-chat ")).toBe(true);
      await command.handler(reload.slice("/zerolux-chat ".length), ctx);
      expect(reloads).toBe(1);
    } finally {
      await command?.handler("off", ctx);
      await handlers.get("session_shutdown")?.({}, ctx);
      if (agentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
      else process.env.PI_CODING_AGENT_DIR = agentDir;
      server.stop(true);
      await rm(root, { recursive: true, force: true });
    }
  },
  20000,
);

unixTest(
  "a pi under a host lets its session go to another host only at rest, asked for durably, with nothing waiting",
  async () => {
    const root = await mkdtemp(join(tmpdir(), "zph-"));
    const workspace = await realpath(root),
      executable = join(root, "zerolux"),
      file = join(workspace, "session.jsonl");
    await writeFile(file, "");
    await writeFile(
      executable,
      `#!/bin/sh
IFS= read -r init
printf '{"type":"invalidate"}\\n'
while IFS= read -r line; do :; done
`,
      { mode: 0o700 },
    );
    const native = "11111111-1111-4111-8111-111111111111";
    // The host ZeroLux runs this pi under, as far as the extension asks it: it is told
    // which links its pi holds, and ends a pi that holds none when the kernel asks.
    const held: string[][] = [];
    let shell: string | undefined;
    const host = new LocalControl(
      join(root, "hosts"),
      {
        describe: () => ({
          kind: "pi-runner",
          native_session_id: native,
          workspace,
          phase: "running",
          dialogs: 1,
          rpc: 1,
          shells: 1,
        }),
        handle: async (method, request) => {
          if (method === "links") held.push(request.link_ids as string[]);
          if (method === "shells") return { shells: shell ? [shell] : [] };
          if (method === "rpc") {
            const command = request.command as { type: string; id: string };
            if (command.type === "bash") shell = command.id;
            if (command.type === "abort_bash") shell = undefined;
          }
          return {};
        },
      },
      "pi-runner",
    );
    await host.start();
    const message = {
      id: "m1",
      conversation_id: "chat",
      author_id: "owner",
      text: "are you there",
      seq: 1,
    };
    let status = "connected";
    let waiting = false;
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const path = new URL(request.url).pathname;
        if (path === "/api/chat/inbox")
          return Response.json({
            session: {
              id: "link",
              actor_id: "pi",
              harness: "pi",
              native_session_id: native,
              workspace,
              status,
            },
            workspace: { id: "ws", name: "W" },
            conversations: [
              {
                id: "chat",
                kind: "direct",
                title: "Chat",
                paused: false,
                members: [
                  {
                    actor_id: "owner",
                    name: "Owner",
                    kind: "human",
                    session_id: null,
                  },
                  {
                    actor_id: "pi",
                    name: "pi",
                    kind: "agent",
                    session_id: "link",
                  },
                ],
              },
            ],
            deliveries: waiting
              ? [{ id: "d1", session_id: "link", status: "stored", message }]
              : [],
          });
        // What waits is not handed over here: this is about whether it waits.
        if (path.endsWith("/dispatch"))
          return new Response(null, { status: 409 });
        return Response.json({});
      },
    });
    const handlers = new Map<string, ((event: any, ctx: any) => unknown)[]>();
    const emit = async (name: string) => {
      for (const handler of handlers.get(name) ?? []) await handler({}, ctx);
    };
    let command!: { handler(args: string, ctx: unknown): Promise<void> };
    let busy = false;
    const ctx = {
      cwd: root,
      sessionManager: {
        getSessionId: () => native,
        getSessionName: () => "fixture",
        getSessionFile: () => file,
        getEntries: () => [],
      },
      isIdle: () => !busy,
      hasPendingMessages: () => false,
      getContextUsage: () => undefined,
      abort() {},
      ui: { setStatus() {}, notify() {} },
    };
    const agentDir = process.env.PI_CODING_AGENT_DIR;
    process.env.PI_CODING_AGENT_DIR = root;
    process.env.ZEROLUX_PI_RUNNER = join(
      root,
      "hosts",
      `${host.instanceId}.json`,
    );
    chatExtension({
      on: (name: string, handler: (event: any, ctx: any) => unknown) => {
        handlers.set(name, [...(handlers.get(name) ?? []), handler]);
      },
      registerTool() {},
      getActiveTools: () => [],
      setActiveTools() {},
      registerCommand: (_: string, value: typeof command) => {
        command = value;
      },
      sendUserMessage() {},
      appendEntry() {},
      events: { on: () => () => {}, emit() {} },
    } as unknown as ExtensionAPI);
    try {
      await emit("session_start");
      const registry = join(root, "zerolux-links");
      const record = JSON.parse(
        await readFile(join(registry, (await readdir(registry))[0]!), "utf8"),
      );
      const call = (body: object) =>
        rpc(record.endpoint, { nonce: record.nonce, ...body });
      const paired = await call({
        method: "pair",
        native_session_id: record.native_session_id,
        workspace,
        workspace_id: "ws",
        base_url: server.url.origin,
        token: "TOKEN",
        executable,
      });
      expect(paired.ok).toBe(true);
      const described = () => call({ method: "describe" });
      expect((await described()).restart).toBe(1);
      const saved = await realpath(file);
      const restart = (check: boolean, rest?: boolean) =>
        call({
          method: "restart",
          rest,
          session_id: "link",
          workspace_id: "ws",
          session_file: saved,
          check,
        });

      // Asked until it says yes: its own reading of the chat is over in a moment.
      const atRest = async () => {
        for (let i = 0; i < 150; i++) {
          if ((await restart(true)).accepted) return true;
          await Bun.sleep(20);
        }
        return false;
      };

      // While it works it is not asked to end.
      busy = true;
      await emit("agent_start");
      expect((await restart(true)).accepted).toBe(false);
      busy = false;
      await emit("agent_settled");
      expect(await atRest()).toBe(true);
      expect(held.at(-1)).toEqual(["link"]);

      // pi is between turns, but the command must finish before changing hosts.
      expect(
        (await call({ method: "shell", link_id: "link", command: "work" })).ok,
      ).toBe(true);
      expect(shell).toBeString();
      expect((await restart(true)).accepted).toBe(false);
      expect(
        (await call({ method: "interrupt", link_id: "link" })).interrupted,
      ).toBe(true);
      expect(shell).toBeUndefined();
      // Even if the notice of its end went missing, the host now says it ended.
      expect(await atRest()).toBe(true);

      // Not before the kernel has asked for it where it stays asked, nor with a message
      // waiting for this pi: it goes on as it was, still linked.
      expect((await restart(false)).accepted).toBe(false);
      status = "attention";
      waiting = true;
      expect((await restart(false)).accepted).toBe(false);
      expect(held.at(-1)).toEqual(["link"]);
      const still = await described();
      expect(still.links).toEqual(["link"]);
      expect(still.taking_over).toBe(false);

      // At rest, asked for, nothing waiting: it lets its link go, tells its host so, and
      // takes no other link while it waits to be ended.
      waiting = false;
      expect(await atRest()).toBe(true);
      // A session that rests stays connected: one being restarted is not taken for it.
      expect((await described()).capabilities).toContain("rest-v1");
      expect((await restart(false, true)).accepted).toBe(false);
      status = "connected";
      expect(await atRest()).toBe(true);
      expect((await restart(false, true)).accepted).toBe(true);
      expect(held.at(-1)).toEqual([]);
      const after = await described();
      expect(after.links).toEqual([]);
      expect(after.taking_over).toBe(true);
    } finally {
      delete process.env.ZEROLUX_PI_RUNNER;
      delete (globalThis as Record<symbol, unknown>)[
        Symbol.for("zerolux.pi.managed-host")
      ];
      await command?.handler("off", ctx);
      await emit("session_shutdown");
      if (agentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
      else process.env.PI_CODING_AGENT_DIR = agentDir;
      server.stop(true);
      await host.close();
      await rm(root, { recursive: true, force: true });
    }
  },
  20000,
);

test("the extension's own commands are dispatched by pi, never sent to the model as text", () => {
  const sent: unknown[][] = [];
  const pi = {
    sendUserMessage: (...args: unknown[]) => sent.push(args),
  } as unknown as ExtensionAPI;
  runCommand(pi, "auto-reload", "followUp");
  runCommand(pi, "reload");
  expect(sent).toEqual([
    [
      "/zerolux-chat auto-reload",
      { expandPromptTemplates: true, deliverAs: "followUp" },
    ],
    ["/zerolux-chat reload", { expandPromptTemplates: true }],
  ]);
});

unixTest(
  "a pi its person turned off says so, through a reload, until it is linked again",
  async () => {
    const root = await mkdtemp(join(tmpdir(), "zpo-"));
    const workspace = await realpath(root),
      executable = join(root, "zerolux");
    await writeFile(
      executable,
      `#!/bin/sh
printf '{"type":"invalidate"}\\n'
while IFS= read -r line; do :; done
`,
      { mode: 0o700 },
    );
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request) {
        if (new URL(request.url).pathname === "/api/chat/inbox")
          return Response.json({
            session: {
              id: "link",
              actor_id: "pi",
              harness: "pi",
              native_session_id: "11111111-1111-4111-8111-111111111111",
              workspace,
              status: "connected",
            },
            conversations: [],
            deliveries: [],
          });
        return Response.json({});
      },
    });
    const ctx = {
      cwd: root,
      sessionManager: {
        getSessionId: () => "11111111-1111-4111-8111-111111111111",
        getSessionName: () => "fixture",
      },
      isIdle: () => true,
      hasPendingMessages: () => false,
      abort() {},
      ui: { setStatus() {}, notify() {} },
    };
    const registry = join(root, "zerolux-links");
    /** One load of the extension, as pi loads it again on a reload. */
    const load = async () => {
      const handlers = new Map<string, (event: any, ctx: any) => unknown>();
      let command!: { handler(args: string, ctx: unknown): Promise<void> };
      chatExtension({
        on: (name: string, handler: (event: any, ctx: any) => unknown) => {
          handlers.set(name, handler);
        },
        registerTool() {},
        getActiveTools: () => [],
        setActiveTools() {},
        registerCommand: (_: string, value: typeof command) => {
          command = value;
        },
        sendUserMessage() {},
        events: { on: () => () => {}, emit() {} },
      } as unknown as ExtensionAPI);
      await handlers.get("session_start")!({}, ctx);
      const [file] = await readdir(registry);
      const record = JSON.parse(await readFile(join(registry, file!), "utf8"));
      const control = (body: object) =>
        rpc(record.endpoint, { nonce: record.nonce, ...body });
      const pair = (token: string) =>
        control({
          method: "pair",
          native_session_id: record.native_session_id,
          workspace,
          workspace_id: "workspace-fixture",
          base_url: server.url.origin,
          token,
          executable,
        });
      const end = () => handlers.get("session_shutdown")?.({}, ctx);
      return { command, control, pair, end };
    };
    const agentDir = process.env.PI_CODING_AGENT_DIR;
    process.env.PI_CODING_AGENT_DIR = root;
    let pi: Awaited<ReturnType<typeof load>> | undefined;
    try {
      pi = await load();
      const first = await pi.pair("TOKEN_1");
      expect(first.ok).toBe(true);
      expect((await pi.control({ method: "describe" })).off).toBe(false);
      // A kernel's own Stop of its link is not its person's off.
      await pi.control({ method: "stop", link_id: first.link_id });
      expect((await pi.control({ method: "describe" })).off).toBe(false);
      expect((await pi.pair("TOKEN_2")).ok).toBe(true);
      await pi.command.handler("off", ctx);
      let described = await pi.control({ method: "describe" });
      expect([described.paired, described.off]).toEqual([false, true]);
      // pi reloads its extensions: the person's off stays.
      await pi.end();
      pi = await load();
      described = await pi.control({ method: "describe" });
      expect([described.paired, described.off]).toEqual([false, true]);
      // Linked again, as its person chose it.
      expect((await pi.pair("TOKEN_3")).ok).toBe(true);
      described = await pi.control({ method: "describe" });
      expect([described.paired, described.off]).toEqual([true, false]);
    } finally {
      await pi?.end();
      if (agentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
      else process.env.PI_CODING_AGENT_DIR = agentDir;
      server.stop(true);
      await rm(root, { recursive: true, force: true });
    }
  },
  15000,
);
