import { expect, test } from "bun:test";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LocalControl } from "./local-control.ts";

const rpc = (endpoint: string, body: unknown) =>
  new Promise<unknown>((resolve, reject) => {
    const socket = connect(endpoint);
    let data = "";
    socket.setEncoding("utf8");
    socket.on("data", (chunk) => (data += chunk));
    socket.on("end", () => resolve(data ? JSON.parse(data) : undefined));
    socket.on("error", reject);
    socket.write(`${JSON.stringify(body)}\n`);
  });

test("only an explicitly safe native failure code crosses the control protocol", async () => {
  const root = await mkdtemp(join(tmpdir(), "zerolux-control-code-"));
  const control = new LocalControl(
    root,
    {
      describe: () => ({ native_session_id: "native", workspace: root }),
      handle: async (method) => {
        throw Object.assign(new Error("fixture"), {
          code: method,
          private: "secret",
        });
      },
    },
    "test",
  );
  try {
    await control.start();
    const name = (await readdir(root)).find((f) => f.endsWith(".json"))!;
    const { endpoint, nonce } = JSON.parse(
      await readFile(join(root, name), "utf8"),
    );
    for (const code of ["pi_runtime_unavailable", "unrecognized"]) {
      const response = (await rpc(endpoint, { nonce, method: code })) as Record<
        string,
        unknown
      >;
      expect(response.ok).toBe(false);
      expect(response.code).toBe(
        code === "pi_runtime_unavailable" ? code : undefined,
      );
      expect(response.private).toBeUndefined();
    }
  } finally {
    await control.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("a request is taken whole, however long it is", async () => {
  const root = await mkdtemp(join(tmpdir(), "zerolux-control-long-"));
  const control = new LocalControl(
    root,
    {
      describe: () => ({ native_session_id: "native", workspace: root }),
      handle: async (_method, request) => ({
        length: String(request.text).length,
      }),
    },
    "test",
  );
  try {
    await control.start();
    const name = (await readdir(root)).find((f) => f.endsWith(".json"))!;
    const { endpoint, nonce } = JSON.parse(
      await readFile(join(root, name), "utf8"),
    );
    const text = "è".repeat(600_000);
    expect(await rpc(endpoint, { nonce, method: "input", text })).toEqual({
      ok: true,
      length: text.length,
    });
  } finally {
    await control.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("a request in progress is still answered when the control closes meanwhile", async () => {
  const root = await mkdtemp(join(tmpdir(), "zerolux-control-"));
  let closing: Promise<void> | undefined;
  try {
    const control: LocalControl = new LocalControl(
      root,
      {
        describe: () => ({ native_session_id: "native", workspace: root }),
        handle: async (method) => {
          // As a runner's Stop: the session ends, and the process closes its control at once.
          closing = control.close();
          await Bun.sleep(20);
          return { done: method };
        },
      },
      "test",
    );
    await control.start();
    const name = (await readdir(root)).find((f) => f.endsWith(".json"))!;
    const { endpoint, nonce } = JSON.parse(
      await readFile(join(root, name), "utf8"),
    );
    expect(await rpc(endpoint, { nonce, method: "stop" })).toEqual({
      ok: true,
      done: "stop",
    });
    await closing;
    // Closed: no descriptor left.
    expect((await readdir(root)).filter((f) => f.endsWith(".json"))).toEqual(
      [],
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a host that serves another native session is found under it, with the same credential", async () => {
  const root = await mkdtemp(join(tmpdir(), "zerolux-control-moved-"));
  let native = "first";
  const control = new LocalControl(
    root,
    {
      describe: () => ({ native_session_id: native, workspace: root }),
      handle: async () => ({}),
    },
    "test",
  );
  try {
    await control.start();
    const read = async () => {
      const names = (await readdir(root)).filter((f) => f.endsWith(".json"));
      expect(names).toHaveLength(1);
      return JSON.parse(await readFile(join(root, names[0]!), "utf8"));
    };
    const before = await read();
    native = "second";
    await control.republish();
    const after = await read();
    expect(after).toEqual({ ...before, native_session_id: "second" });
    expect(await readdir(root)).toHaveLength(1);
    // A request naming the new session is answered; one naming the old is refused.
    const ask = (id: string) =>
      rpc(after.endpoint, {
        nonce: after.nonce,
        method: "fixture",
        native_session_id: id,
      }) as Promise<{ ok: boolean }>;
    expect((await ask("second")).ok).toBe(true);
    expect((await ask("first")).ok).toBe(false);
  } finally {
    await control.close();
    expect(await readdir(root)).toHaveLength(0);
    await rm(root, { recursive: true, force: true });
  }
});
