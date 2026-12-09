import { kernelUrl, request } from "./client";
import type { DiffLine } from "./tool-view";

/**
 * A line of git's diff: a hunk's header, or a line kept, added or removed (as a tool's
 * `DiffLine`), with its numbers.
 */
export interface GitDiffLine {
  kind: "hunk" | DiffLine["kind"];
  text: string;
  /** Its number in the file before. */
  old?: number;
  /** Its number in the file after. */
  new?: number;
}

/** A file's unified diff as lines, with how many were added and removed. */
export interface GitDiff {
  lines: GitDiffLine[];
  added: number;
  removed: number;
  /** Git shows no lines for a binary file. */
  binary: boolean;
}

/** The lines of a file's unified diff, numbered as in the files before and after. */
export function parseGitDiff(diff: string): GitDiff {
  const result: GitDiff = { lines: [], added: 0, removed: 0, binary: false };
  let hunk = false;
  let old = 0;
  let next = 0;
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --")) hunk = false;
    else if (line.startsWith("@@")) {
      const range = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
      if (!range) {
        hunk = false;
        continue;
      }
      old = Number(range[1]);
      next = Number(range[2]);
      hunk = true;
      result.lines.push({ kind: "hunk", text: line });
    } else if (!hunk) {
      if (line.startsWith("Binary files ")) result.binary = true;
    } else if (line.startsWith("+")) {
      result.lines.push({ kind: "added", text: line.slice(1), new: next++ });
      result.added++;
    } else if (line.startsWith("-")) {
      result.lines.push({ kind: "removed", text: line.slice(1), old: old++ });
      result.removed++;
    } else if (line.startsWith(" "))
      result.lines.push({
        kind: "same",
        text: line.slice(1),
        old: old++,
        new: next++,
      });
  }
  return result;
}

/** The owner's note on lines of a file, as input for the session: where, then what. */
export const lineComment = (
  path: string,
  from: number,
  to: number,
  text: string,
) => `${path}:${from === to ? from : `${from}-${to}`}: ${text.trim()}`;

/** A file of the session's folder, its text as it is now. */
export const sessionFile = (
  sessionId: string,
  path: string,
  kernel = kernelUrl(),
) =>
  request<{ path: string; text: string }>(
    kernel,
    `/sessions/${encodeURIComponent(sessionId)}/file?path=${encodeURIComponent(path)}`,
  ).then(({ text }) => text);
