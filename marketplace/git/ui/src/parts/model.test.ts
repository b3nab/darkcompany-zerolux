import { expect, test } from "bun:test";
import {
  ago,
  allIncluded,
  authorOf,
  checkCounts,
  checksOf,
  discardedOf,
  inCommit,
  included,
  joinParts,
  nextStep,
  requestDraft,
  shownLetter,
  split,
  stepFile,
} from "./model";
import type { Change, Commit, PullRequest, Status } from "./model";

const change = (
  path: string,
  staged: string,
  unstaged: string,
  more: Partial<Change> = {},
): Change => ({
  path,
  from: null,
  staged,
  unstaged,
  added: 1,
  removed: 0,
  binary: false,
  conflict: false,
  ...more,
});

const status = (more: Partial<Status> = {}): Status => ({
  repo: true,
  unborn: false,
  remote: true,
  operation: null,
  branch: "cedar/export",
  head: "9f3c2a1",
  upstream: "origin/cedar/export",
  ahead: 0,
  behind: 0,
  reconcile: null,
  changes: [],
  discarded: [],
  ...more,
});

const commit = (subject: string, more: Partial<Commit> = {}): Commit => ({
  oid: subject,
  short: subject.slice(0, 7),
  subject,
  message: subject,
  author: "cedar",
  at: 0,
  pushed: false,
  merge: false,
  ...more,
});

test("a file is in the next commit wholly, not at all, or in part, as the index holds it", () => {
  expect(included(change("a", "M", "."))).toBe(true);
  expect(included(change("b", ".", "M"))).toBe(false);
  expect(included(change("c", "M", "M"))).toBe("mixed");
  // Untracked: not in the commit until it is staged.
  expect(included(change("d", ".", "?"))).toBe(false);
});

test("the box over all of them says all, none or some, and conflicts are not counted", () => {
  const conflict = change("x", "U", "U", { conflict: true });
  expect(allIncluded([change("a", "M", "."), conflict])).toBe(true);
  expect(allIncluded([change("a", ".", "M"), change("b", ".", "?")])).toBe(
    false,
  );
  expect(allIncluded([change("a", "M", "."), change("b", ".", "M")])).toBe(
    "mixed",
  );
  expect(
    inCommit([change("a", "M", "M"), change("b", ".", "M"), conflict]),
  ).toBe(1);
});

test("an untracked file shows as one the commit adds", () => {
  expect(shownLetter(change("a", ".", "?"))).toBe("A");
  expect(shownLetter(change("b", "R", "M"))).toBe("R");
  expect(shownLetter(change("c", ".", "D"))).toBe("D");
});

test("what comes next goes from finishing an operation to opening a pull request", () => {
  const open = { open: false, gh: "ok" as const };
  const conflict = change("x", "U", "U", { conflict: true });
  expect(
    nextStep(
      status({
        operation: "merge",
        changes: [conflict, change("a", "M", ".")],
      }),
      open,
    ),
  ).toEqual({ kind: "continue", operation: "merge", left: 1 });
  // Nothing chosen: all of it; some chosen: those.
  expect(
    nextStep(
      status({ changes: [change("a", ".", "M"), change("b", ".", "?")] }),
      open,
    ),
  ).toEqual({ kind: "commit", files: 2, all: true });
  expect(
    nextStep(
      status({ changes: [change("a", "M", "M"), change("b", ".", "?")] }),
      open,
    ),
  ).toEqual({ kind: "commit", files: 1, all: false });
  expect(nextStep(status({ behind: 1 }), open)).toEqual({
    kind: "pull",
    commits: 1,
    reconcile: null,
  });
  // Gone apart from the remote: the pull joins them, as the repository says.
  expect(
    nextStep(status({ behind: 1, ahead: 2, reconcile: "merge" }), open),
  ).toEqual({ kind: "pull", commits: 1, reconcile: "merge" });
  expect(nextStep(status({ upstream: null, ahead: null }), open)).toEqual({
    kind: "publish",
  });
  expect(nextStep(status({ ahead: 3 }), open)).toEqual({
    kind: "push",
    commits: 3,
  });
  expect(nextStep(status(), open)).toEqual({ kind: "request" });
  // A request already open, gh unable, the base branch, a detached HEAD: nothing.
  expect(nextStep(status(), { open: true, gh: "ok" })).toBeUndefined();
  expect(nextStep(status(), { open: false, gh: "missing" })).toBeUndefined();
  expect(nextStep(status({ branch: "main" }), open)).toBeUndefined();
  expect(nextStep(status({ branch: null }), open)).toBeUndefined();
  // With no remote there is nowhere to publish the branch.
  expect(
    nextStep(status({ upstream: null, ahead: null, remote: false }), open),
  ).toBeUndefined();
  // Unknown counts are no reason to pull or push.
  expect(nextStep(status({ ahead: null, behind: null }), open)).toEqual({
    kind: "request",
  });
});

const header = (path: string) => [
  `diff --git a/${path} b/${path}`,
  `--- a/${path}`,
  `+++ b/${path}`,
];

test("a file's parts in and out of the commit are one patch, in their places in the file", () => {
  const staged = [
    ...header("a.ts"),
    "@@ -10,2 +10,2 @@ total",
    "-old",
    "+new",
  ].join("\n");
  const unstaged = [
    ...header("a.ts"),
    "@@ -1,1 +1,2 @@",
    " top",
    "+added",
    "@@ -30 +31 @@ end",
    "-gone",
  ].join("\n");
  const { patch, sides } = joinParts(staged, unstaged);
  expect(sides).toEqual([
    { staged: false, hunk: 0, header: "@@ -1,1 +1,2 @@" },
    { staged: true, hunk: 0, header: "@@ -10,2 +10,2 @@ total" },
    { staged: false, hunk: 1, header: "@@ -30 +31 @@ end" },
  ]);
  expect(patch.split("\n")).toEqual([
    "@@ -1,1 +1,2 @@",
    " top",
    "+added",
    "@@ -10,2 +10,2 @@ total",
    "-old",
    "+new",
    "@@ -30 +31 @@ end",
    "-gone",
  ]);
  // A binary file keeps saying so.
  expect(
    joinParts("", "Binary files a/x.png and b/x.png differ").patch,
  ).toContain("Binary files");
});

test("the file before or after the open one stops at either end", () => {
  const paths = ["a", "b", "c"];
  expect(stepFile(paths, "b", 1)).toBe("c");
  expect(stepFile(paths, "a", -1)).toBeUndefined();
  expect(stepFile(paths, "c", 1)).toBeUndefined();
  expect(stepFile(paths, "gone", 1)).toBeUndefined();
});

test("a pull request is drafted from the branch's own commits, oldest first", () => {
  // What the base branch was merged into it with is not its own words.
  const commits = [
    commit("Remove legacy CSV"),
    commit("Merge branch 'main' into cedar/export", { merge: true }),
    commit("Add tests for rounding"),
    commit("Export invoices as CSV"),
  ];
  expect(requestDraft(commits)).toEqual({
    title: "Export invoices as CSV",
    body: "- Export invoices as CSV\n- Add tests for rounding\n- Remove legacy CSV",
  });
  expect(requestDraft([commit("Only one")])).toEqual({
    title: "Only one",
    body: "",
  });
  expect(requestDraft([])).toEqual({ title: "", body: "" });
});

test("a discard's record is read as given or as the last of its list", () => {
  const record = { id: "d1", paths: ["a"], at: 1 };
  expect(discardedOf({ discarded: record })).toEqual(record);
  expect(
    discardedOf({ discarded: [{ id: "d0", paths: [], at: 0 }, record] }),
  ).toEqual(record);
  expect(discardedOf({})).toBeUndefined();
});

test("a commit's author is a workspace's actor by name, whatever the case", () => {
  const actors = [
    { id: "1", name: "Cedar" },
    { id: "2", name: "owner" },
  ];
  expect(authorOf("cedar", actors)?.id).toBe("1");
  expect(authorOf("someone", actors)).toBeUndefined();
});

test("how long ago is short, then the day", () => {
  const now = Date.UTC(2026, 11, 9, 12);
  const at = (minutes: number) => now / 1000 - minutes * 60;
  expect(ago(at(0), now)).toBe("now");
  expect(ago(at(12), now)).toBe("12m");
  expect(ago(at(180), now)).toBe("3h");
  expect(ago(at(2 * 24 * 60), now)).toBe("2d");
  expect(ago(at(30 * 24 * 60), now)).toBe("2026-11-09");
});

test("a path shows as its file's name and its folder", () => {
  expect(split("src/parts/model.ts")).toEqual({
    name: "model.ts",
    folder: "src/parts",
  });
  expect(split("README.md")).toEqual({ name: "README.md", folder: "" });
});

test("a pull request's checks are read from GitHub's check runs and commit statuses", () => {
  const pr: PullRequest = {
    number: 7,
    url: "https://github.example/pull/7",
    title: "Change",
    state: "OPEN",
    isDraft: false,
    mergeable: "MERGEABLE",
    reviewDecision: "",
    headRefName: "change",
    baseRefName: "main",
    statusCheckRollup: [
      {
        __typename: "CheckRun",
        name: "build",
        status: "COMPLETED",
        conclusion: "SUCCESS",
        detailsUrl: "https://github.example/runs/1",
      },
      {
        __typename: "CheckRun",
        name: "test",
        status: "IN_PROGRESS",
        conclusion: null,
      },
      {
        __typename: "CheckRun",
        name: "lint",
        status: "COMPLETED",
        conclusion: "FAILURE",
      },
      {
        __typename: "CheckRun",
        name: "docs",
        status: "COMPLETED",
        conclusion: "SKIPPED",
      },
      { __typename: "StatusContext", context: "deploy", state: "PENDING" },
      {
        __typename: "StatusContext",
        context: "preview",
        state: "SUCCESS",
        targetUrl: "https://preview.example",
      },
      { __typename: "StatusContext", context: "audit", state: "ERROR" },
    ],
  };
  const checks = checksOf(pr);
  expect(checks.map((check) => [check.name, check.state])).toEqual([
    ["build", "passed"],
    ["test", "pending"],
    ["lint", "failed"],
    ["docs", "skipped"],
    ["deploy", "pending"],
    ["preview", "passed"],
    ["audit", "failed"],
  ]);
  expect(checks[0]!.url).toBe("https://github.example/runs/1");
  expect(checkCounts(checks)).toEqual([
    { state: "passed", count: 2 },
    { state: "failed", count: 2 },
    { state: "pending", count: 2 },
  ]);
  expect(checksOf({ ...pr, statusCheckRollup: null })).toEqual([]);
});
