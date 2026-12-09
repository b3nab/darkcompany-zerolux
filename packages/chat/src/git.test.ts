import { expect, test } from "bun:test";
import { lineComment, parseGitDiff } from "./git";

test("a file's diff reads as numbered lines, before and after", () => {
  const diff = [
    "diff --git a/notes.md b/notes.md",
    "index 1111111..2222222 100644",
    "--- a/notes.md",
    "+++ b/notes.md",
    "@@ -1,3 +1,3 @@ Title",
    " aspen",
    "-birch",
    "+cedar",
    " maple",
    "@@ -10,0 +11,1 @@",
    "+olive",
    "\\ No newline at end of file",
    "",
  ].join("\n");
  const { lines, added, removed, binary } = parseGitDiff(diff);
  expect([added, removed, binary]).toEqual([2, 1, false]);
  expect(lines.map((line) => [line.kind, line.old, line.new])).toEqual([
    ["hunk", undefined, undefined],
    ["same", 1, 1],
    ["removed", 2, undefined],
    ["added", undefined, 2],
    ["same", 3, 3],
    ["hunk", undefined, undefined],
    ["added", undefined, 11],
  ]);
  // Header lines that look like changes are not lines of the file.
  expect(lines.some((line) => line.text.includes("b/notes.md"))).toBe(false);
  expect(
    parseGitDiff(
      "diff --git a/logo.png b/logo.png\nBinary files a/logo.png and b/logo.png differ\n",
    ).binary,
  ).toBe(true);
});

test("a note names its file and its lines", () => {
  expect(lineComment("src/a.ts", 12, 12, " Use bun ")).toBe(
    "src/a.ts:12: Use bun",
  );
  expect(lineComment("src/a.ts", 12, 18, "Simpler")).toBe(
    "src/a.ts:12-18: Simpler",
  );
});

test("combined conflict hunks have no ordinary lines to stage or annotate", () => {
  const ordinary = "diff --git a/a b/a\n@@ -1 +1 @@\n-old\n+new\n";
  const combined =
    "diff --cc b\n--- a/b\n+++ b/b\n@@@ -1,1 -1,1 +1,1 @@@\n++both\n";
  expect(parseGitDiff(ordinary + combined)).toEqual(parseGitDiff(ordinary));
});
