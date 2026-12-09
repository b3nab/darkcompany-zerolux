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

test("a file in conflict is read as it is now, numbered in it, with the marks around both sides added", () => {
  // As `git diff` gives a file both sides changed, in the middle of a merge.
  const combined = [
    "diff --cc docs/guide.md",
    "index 7a1c0d2,5b0f3e1..0000000",
    "--- a/docs/guide.md",
    "+++ b/docs/guide.md",
    "@@@ -2,3 -2,3 +2,7 @@@",
    "  ",
    "  first",
    "++<<<<<<< HEAD",
    " +second, as main has it",
    "++=======",
    "+ second, as incoming has it",
    "++>>>>>>> incoming",
    "- a line our side lost",
    " -a line their side lost",
    "",
  ].join("\n");
  const parsed = parseGitDiff(combined);
  expect(parsed.lines.slice(1)).toEqual([
    { kind: "same", text: "", new: 2 },
    { kind: "same", text: "first", new: 3 },
    { kind: "added", text: "<<<<<<< HEAD", new: 4 },
    { kind: "same", text: "second, as main has it", new: 5 },
    { kind: "added", text: "=======", new: 6 },
    { kind: "same", text: "second, as incoming has it", new: 7 },
    { kind: "added", text: ">>>>>>> incoming", new: 8 },
  ]);
  expect(parsed.lines[0]).toEqual({
    kind: "hunk",
    text: "@@@ -2,3 -2,3 +2,7 @@@",
  });
  expect([parsed.added, parsed.removed]).toEqual([3, 0]);
  // An ordinary diff after it is read as before.
  const ordinary = "diff --git a/a b/a\n@@ -1 +1 @@\n-old\n+new\n";
  expect(parseGitDiff(combined + ordinary).lines.slice(8)).toEqual(
    parseGitDiff(ordinary).lines,
  );
});
