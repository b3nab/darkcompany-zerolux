import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { alive, app, quit, reopen, stop, trees, until } from "./run-app";

test.skipIf(process.platform !== "darwin" || !app)(
  "asked to open while it closes, as `open` asks an app that still runs, the app opens again once closed",
  async () => {
    const temp = await mkdtemp(join(tmpdir(), "zerolux-reopen-"));
    const notes = join(temp, `zerolux-trees-${process.getuid!()}`);
    let running: { pid: number }[] = [];
    // A test that fails leaves no app behind, with the kernel inside it.
    let opened: ReturnType<typeof Bun.spawn> | undefined;
    let next: number | undefined;
    try {
      // This computer's ZeroLux, started with the app each time it opens: the app that opens
      // again runs it again, which is how it is found. No window is shown.
      const port = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        fetch: () => new Response(),
      });
      const free = port.port;
      await port.stop(true);
      const profile = crypto.randomUUID();
      await mkdir(join(temp, "data"), { recursive: true });
      await Bun.write(
        join(temp, "data", "workspaces.json"),
        JSON.stringify({
          version: 4,
          selected: profile,
          profiles: [
            {
              id: profile,
              name: "Fixture",
              instance_id: null,
              source: { kind: "local" },
              app_ui: true,
              start_on_launch: true,
            },
          ],
          instance: {
            directory: join(temp, "instance"),
            network: { listen: "127.0.0.1", port: free },
          },
        }),
      );
      const child = Bun.spawn(
        [app!, "--autostart", "-ApplePersistenceIgnoreState", "YES"],
        {
          env: {
            ...process.env,
            ZEROLUX_DESKTOP_DATA_DIR: join(temp, "data"),
            TMPDIR: temp,
          },
          stdout: "ignore",
          stderr: "ignore",
        },
      );
      opened = child;
      running = await until(async () => {
        const list = await trees(temp, child.pid);
        return list.length ? list : undefined;
      }, 60);
      // Quit, then opened again while its kernel stops, which takes seconds.
      await quit(child.pid);
      await reopen(child.pid);
      await until(async () => (alive(child.pid) ? undefined : true), 60);
      // The app of the same data, after it: its kernel's trees are under its own process.
      const after = await until(async () => {
        const pids = (await readdir(notes).catch(() => [])).map((name) =>
          Number(name.split("-")[0]),
        );
        return pids.find((pid) => pid !== child.pid && alive(pid));
      }, 60);
      next = after;
      running = await trees(temp, after);
      await quit(after);
      await until(async () => (alive(after) ? undefined : true), 60);
      expect(alive(after)).toBe(false);
    } finally {
      opened?.kill("SIGKILL");
      stop(running);
      if (next && alive(next)) process.kill(next, "SIGKILL");
      await rm(temp, { recursive: true, force: true });
    }
  },
  240_000,
);
