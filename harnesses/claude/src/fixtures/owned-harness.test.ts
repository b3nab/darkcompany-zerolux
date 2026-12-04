import { expect, test } from "bun:test";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * What a runner says of itself in its registry, read as the kernel reads it: a descriptor
 * still being written is read again until it is whole.
 */
async function described(registry: string) {
  for (let i = 0; i < 100; i++) {
    await Bun.sleep(50);
    const descriptor = (await readdir(registry).catch(() => [])).find((f) =>
      f.endsWith(".json"),
    );
    if (!descriptor) continue;
    try {
      return JSON.parse(await readFile(join(registry, descriptor), "utf8"));
    } catch {
      // Made, not yet written.
    }
  }
  throw new Error("The runner did not describe itself");
}

const rpc = (endpoint: string, body: unknown) =>
  new Promise<Record<string, unknown>>((resolve, reject) => {
    const socket = connect(endpoint);
    let data = "";
    socket.setEncoding("utf8");
    socket.on("data", (chunk) => (data += chunk));
    socket.on("end", () => resolve(JSON.parse(data)));
    socket.on("error", reject);
    socket.write(`${JSON.stringify(body)}\n`);
  });

// Windows has no SIGTERM to leave on.
test.skipIf(process.platform === "win32")(
  "the fixture runner registers, answers describe, and leaves cleanly on SIGTERM",
  async () => {
    const root = await mkdtemp(join(tmpdir(), "zerolux-harness-"));
    const registry = join(root, "registry");
    const native = crypto.randomUUID();
    const child = Bun.spawn(
      [process.execPath, join(import.meta.dir, "owned-harness.ts")],
      {
        env: {
          ...process.env,
          ZEROLUX_RUNNER_REGISTRY: registry,
          ZEROLUX_NATIVE_SESSION: native,
          ZEROLUX_WORKSPACE: root,
          ZEROLUX_PERMISSION_MODE: "default",
        },
        stderr: "pipe",
      },
    );
    try {
      const info = await described(registry);
      expect(info).toMatchObject({
        kind: "claude-runner",
        native_session_id: native,
        permission_mode: "default",
        bound: false,
      });
      const answered = await rpc(info.endpoint, {
        nonce: info.nonce,
        method: "describe",
      });
      expect(answered).toMatchObject({ ok: true, native_session_id: native });
      // A wrong nonce gets nothing.
      expect(
        (await rpc(info.endpoint, { nonce: "wrong", method: "describe" })).ok,
      ).toBe(false);
      child.kill("SIGTERM");
      expect(await child.exited).toBe(0);
      // The descriptor goes with it: nothing of the runner is left behind.
      expect(await readdir(registry)).toEqual([]);
    } finally {
      child.kill();
      await rm(root, { recursive: true, force: true });
    }
  },
);

test("a fixture runner stopped before any bind answers and exits", async () => {
  const root = await mkdtemp(join(tmpdir(), "zerolux-harness-"));
  const registry = join(root, "registry");
  const child = Bun.spawn(
    [process.execPath, join(import.meta.dir, "owned-harness.ts")],
    {
      env: {
        ...process.env,
        ZEROLUX_RUNNER_REGISTRY: registry,
        ZEROLUX_NATIVE_SESSION: crypto.randomUUID(),
        ZEROLUX_WORKSPACE: root,
        ZEROLUX_PERMISSION_MODE: "default",
      },
      stderr: "pipe",
    },
  );
  try {
    const info = await described(registry);
    expect(
      await rpc(info.endpoint, {
        nonce: info.nonce,
        method: "stop",
        link_id: "session",
      }),
    ).toEqual({ ok: true });
    expect(await child.exited).toBe(0);
  } finally {
    child.kill();
    await rm(root, { recursive: true, force: true });
  }
});
