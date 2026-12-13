import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentLinkChild } from "./agent-link.ts";

const unixTest = process.platform === "win32" ? test.skip : test;
unixTest.each([
  "zerolux",
  "zerolux.exe",
  "zerolux-desktop",
  "zerolux-desktop.exe",
])(
  "%s subscriber receives token only on private stdin and exits on EOF",
  async (binary) => {
    const root = await mkdtemp(join(tmpdir(), "zl-link-fixture-"));
    const executable = join(root, binary);
    await writeFile(
      executable,
      `#!/bin/sh
cd "$(dirname "$0")" || exit 1
printf '%s\\n' "$@" > args
IFS= read -r init
printf '%s\\n' "$init" > init
printf '%s\\n' "$init" >&2
printf '{"type":"invalidate"}\\n'
while IFS= read -r line; do :; done
`,
      { mode: 0o700 },
    );
    let invalidations = 0,
      lost = 0;
    const child = new AgentLinkChild(
      () => {
        invalidations++;
      },
      () => {
        lost++;
      },
    );
    try {
      await child.start(executable, "http://127.0.0.1:1234", "FIXTURE_SECRET");
      expect(invalidations).toBe(1);
      expect(await readFile(join(root, "args"), "utf8")).toBe("agent-link\n");
      expect(JSON.parse(await readFile(join(root, "init"), "utf8"))).toEqual({
        base_url: "http://127.0.0.1:1234",
        token: "FIXTURE_SECRET",
      });
      await Promise.all([child.stop(), child.stop()]);
      expect(lost).toBe(0);
    } finally {
      await child.stop();
      await rm(root, { recursive: true, force: true });
    }
  },
);
/** A subscriber whose first `quick` runs join and end at once; later ones stay until stdin closes. */
async function endingSubscriber(quick: number) {
  const root = await mkdtemp(join(tmpdir(), "zl-link-again-"));
  await writeFile(join(root, "quick"), String(quick));
  const executable = join(root, "zerolux");
  await writeFile(
    executable,
    `#!/bin/sh
cd "$(dirname "$0")" || exit 1
IFS= read -r init
printf 'x' >> starts
printf '{"type":"invalidate"}\\n'
[ "$(( $(wc -c < starts) ))" -le "$(cat quick)" ] && exit 0
while IFS= read -r line; do :; done
`,
    { mode: 0o700 },
  );
  const joins: number[] = [];
  const lost: boolean[] = [];
  const child = new AgentLinkChild(
    () => joins.push(Date.now()),
    (restarting) => lost.push(restarting),
  );
  const starts = () => readFile(join(root, "starts"), "utf8");
  return { root, executable, child, joins, lost, starts };
}
unixTest(
  "a subscriber that ends by itself starts again, each time later while it keeps ending",
  async () => {
    const { root, executable, child, joins, lost, starts } =
      await endingSubscriber(2);
    try {
      await child.start(executable, "http://127.0.0.1:1234", "SECRET");
      for (let tries = 0; joins.length < 3 && tries < 800; tries++)
        await Bun.sleep(10);
      expect(await starts()).toBe("xxx");
      expect(lost).toEqual([true, true]);
      expect(joins[1]! - joins[0]!).toBeGreaterThanOrEqual(900);
      expect(joins[2]! - joins[1]!).toBeGreaterThanOrEqual(1500);
      await child.stop();
      expect(lost).toEqual([true, true]);
    } finally {
      await child.stop();
      await rm(root, { recursive: true, force: true });
    }
  },
);
unixTest(
  "a subscriber stopped while it waits to start again stays stopped",
  async () => {
    const { root, executable, child, lost, starts } = await endingSubscriber(1);
    try {
      await child.start(executable, "http://127.0.0.1:1234", "SECRET");
      for (let tries = 0; lost.length < 1 && tries < 500; tries++)
        await Bun.sleep(10);
      expect(lost).toEqual([true]);
      await child.stop();
      await Bun.sleep(1500);
      expect(await starts()).toBe("x");
    } finally {
      await child.stop();
      await rm(root, { recursive: true, force: true });
    }
  },
);
unixTest(
  "malformed subscriber stdout cannot be treated as a notification or command",
  async () => {
    const root = await mkdtemp(join(tmpdir(), "zl-link-bad-"));
    const executable = join(root, "zerolux");
    await writeFile(
      executable,
      '#!/bin/sh\nprintf \'{"type":"execute","command":"must-not-run"}\\n\'\n',
      { mode: 0o700 },
    );
    let invalidations = 0;
    const child = new AgentLinkChild(
      () => {
        invalidations++;
      },
      () => {},
    );
    try {
      await expect(
        child.start(executable, "http://127.0.0.1:1234", "SECRET"),
      ).rejects.toThrow();
      expect(invalidations).toBe(0);
    } finally {
      await child.stop();
      await rm(root, { recursive: true, force: true });
    }
  },
);
test("subscriber executable must be an absolute ZeroLux binary, not a shell command", async () => {
  const child = new AgentLinkChild(
    () => {},
    () => {},
  );
  await expect(
    child.start("zerolux && touch bad", "http://127.0.0.1", "SECRET"),
  ).rejects.toThrow();
  await expect(
    child.start("/bin/sh", "http://127.0.0.1", "SECRET"),
  ).rejects.toThrow();
  await expect(
    child.start("/tmp/zerolux-desktop --other", "http://127.0.0.1", "SECRET"),
  ).rejects.toThrow();
  await expect(
    child.start("/tmp/zerolux-preview", "http://127.0.0.1", "SECRET"),
  ).rejects.toThrow();
  await child.stop();
});
