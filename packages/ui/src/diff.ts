import type { DiffPart } from "./components";

/**
 * Each line's part, as an app draws a Diff's parts: the `@@` line that starts one has it, in
 * the order git gives them; any other line has none.
 */
export function diffParts(
  lines: { kind: string; text: string }[],
): (DiffPart | undefined)[] {
  let index = 0;
  return lines.map((line) =>
    line.kind === "hunk" ? { index: index++, header: line.text } : undefined,
  );
}
