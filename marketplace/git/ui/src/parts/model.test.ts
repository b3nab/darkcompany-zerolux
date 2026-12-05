import { expect, test } from "bun:test";
import { checksOf, isStaged, isUnstaged, sideOf, split } from "./model";
import type { Change, PullRequest } from "./model";

const change = (path: string, staged: string, unstaged: string): Change => ({
  path,
  from: null,
  staged,
  unstaged,
});

test("a change is on the side its letters say, or on both", () => {
  const both = change("a.txt", "M", "M");
  const untracked = change("b.txt", ".", "?");
  const added = change("c.txt", "A", ".");
  expect([both, untracked, added].filter(isStaged)).toEqual([both, added]);
  expect([both, untracked, added].filter(isUnstaged)).toEqual([
    both,
    untracked,
  ]);
});

test("an opened change follows its file to the other side, and closes when it is no longer changed", () => {
  const changes = [change("a.txt", "M", "."), change("b.txt", ".", "M")];
  expect(sideOf(changes, { path: "a.txt", staged: true })).toEqual({
    change: changes[0]!,
    staged: true,
  });
  // Staged since it was opened: it shows on the side it is on now.
  expect(sideOf(changes, { path: "a.txt", staged: false })).toEqual({
    change: changes[0]!,
    staged: true,
  });
  expect(sideOf(changes, { path: "b.txt", staged: true })).toEqual({
    change: changes[1]!,
    staged: false,
  });
  expect(sideOf(changes, { path: "gone.txt", staged: false })).toBeUndefined();
  expect(sideOf(changes, undefined)).toBeUndefined();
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
  expect(checksOf(pr).map((check) => [check.name, check.state])).toEqual([
    ["build", "passed"],
    ["test", "pending"],
    ["lint", "failed"],
    ["docs", "skipped"],
    ["deploy", "pending"],
    ["preview", "passed"],
    ["audit", "failed"],
  ]);
  expect(checksOf(pr)[0]!.url).toBe("https://github.example/runs/1");
  expect(checksOf(pr)[5]!.url).toBe("https://preview.example");
  expect(checksOf({ ...pr, statusCheckRollup: null })).toEqual([]);
});
