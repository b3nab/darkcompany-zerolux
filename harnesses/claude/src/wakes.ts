import { createReadStream } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

/** Claude Code's tools that have a session wake later by itself. `/loop` uses them too. */
export const WAKES = ["CronCreate", "ScheduleWakeup"];

/**
 * Whether a session ever set itself a wake-up, by its transcript. One that did may be woken
 * still: Claude Code takes up a resumed session's schedules again, and says what they are
 * only as a turn ends.
 */
export async function wakes(
  nativeSessionId: string,
  config = process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"),
) {
  const projects = join(config, "projects");
  for (const project of await readdir(projects)) {
    const path = join(projects, project, `${nativeSessionId}.jsonl`);
    if (!(await stat(path).catch(() => undefined))?.isFile()) continue;
    const lines = createInterface({ input: createReadStream(path) });
    // A transcript also says which tools there are: only a call is one.
    for await (const line of lines)
      if (WAKES.some((tool) => line.includes(`"${tool}"`)) && called(line))
        return true;
  }
  return false;
}

function called(line: string) {
  try {
    const content = JSON.parse(line)?.message?.content;
    return (
      Array.isArray(content) &&
      content.some(
        (part) => part?.type === "tool_use" && WAKES.includes(part.name),
      )
    );
  } catch {
    return false; // Not whole: the end of a transcript whose Claude Code ended writing it.
  }
}
