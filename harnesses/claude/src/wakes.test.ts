import { afterEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { wakes } from "./wakes.ts";

const made: string[] = [];
afterEach(async () => {
  for (const path of made.splice(0)) await rm(path, { recursive: true });
});

test("a session that ever set itself a wake-up is known by its transcript, however long", async () => {
  const config = await mkdtemp(join(tmpdir(), "zcl-wakes-"));
  made.push(config);
  const project = join(config, "projects", "-work");
  await mkdir(project, { recursive: true });
  const line = (content: unknown) =>
    `${JSON.stringify({ type: "assistant", message: { content } })}\n`;
  const said = line([{ type: "text", text: "x".repeat(70_000) }]);
  const named =
    line([{ type: "text", text: '"CronCreate"' }]) +
    `${JSON.stringify({ type: "attachment", tools: [{ name: "CronCreate" }] })}\n`;
  const call = line([{ type: "tool_use", id: "t", name: "CronCreate" }]);
  await writeFile(join(project, "plain.jsonl"), said + named + said);
  await writeFile(join(project, "waking.jsonl"), said + call + said);
  expect(await wakes("plain", config)).toBe(false);
  expect(await wakes("waking", config)).toBe(true);
  expect(await wakes("unwritten", config)).toBe(false);
  // Cut as it was written: what is whole counts.
  await writeFile(join(project, "cut.jsonl"), call + said.slice(0, 100));
  expect(await wakes("cut", config)).toBe(true);
});
