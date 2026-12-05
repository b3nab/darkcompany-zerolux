import type { Tone } from "@zerolux/ui";

/**
 * A changed path, with git's letters for the index (`staged`) and the working tree
 * (`unstaged`): M, A, D, R, C, T or U; `?` untracked; `.` nothing.
 */
export interface Change {
  path: string;
  /** Where a renamed or copied file came from. */
  from: string | null;
  staged: string;
  unstaged: string;
}

/** What git sees in a session's folder. */
export interface Status {
  /** The branch checked out; null when HEAD is detached. */
  branch: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  changes: Change[];
}

/** What git's letters say, in words. */
export const changeLabels: Record<string, string> = {
  M: "Modified",
  A: "Added",
  D: "Deleted",
  R: "Renamed",
  C: "Copied",
  T: "Type changed",
  U: "Conflict",
  "?": "Untracked",
};

/** A change with something staged for the next commit. */
export const isStaged = (change: Change) => change.staged !== ".";
/** A change with something not staged yet, an untracked file included. */
export const isUnstaged = (change: Change) => change.unstaged !== ".";

/**
 * Git's letter as a list shows it. Untracked reads as U, as editors show it, so a conflict
 * (git's U) reads as !.
 */
export const shownLetter = (letter: string) =>
  letter === "?" ? "U" : letter === "U" ? "!" : letter;

/** How loud a letter is: what was added, what was lost or clashes, and the rest. */
export const letterTone = (letter: string): Tone =>
  letter === "A" || letter === "?"
    ? "success"
    : letter === "D" || letter === "U"
      ? "danger"
      : "warning";

/** A path as a list shows it: the file's name, then its folder. */
export function split(path: string): { name: string; folder: string } {
  const cut = path.lastIndexOf("/");
  return cut < 0
    ? { name: path, folder: "" }
    : { name: path.slice(cut + 1), folder: path.slice(0, cut) };
}

/** So many of something, said as a person would: `1 file`, `3 files`. */
export const counted = (count: number, one: string) =>
  `${count} ${one}${count === 1 ? "" : "s"}`;

/** Where the branch stands against its upstream. */
export const standing = (status: Status) =>
  status.upstream
    ? `${status.upstream} · ${status.ahead} ahead · ${status.behind} behind`
    : "Not published";

/** A check of a pull request, from GitHub's checks or its commit statuses. */
export interface Check {
  name: string;
  state: "pending" | "passed" | "failed" | "skipped";
  url?: string;
}

/** GitHub's check run or commit status, as `gh` gives it. */
type RawCheck =
  | {
      __typename: "CheckRun";
      name: string;
      status: string;
      conclusion: string | null;
      detailsUrl?: string;
    }
  | {
      __typename: "StatusContext";
      context: string;
      state: string;
      targetUrl?: string;
    };

/** The branch's pull request, as GitHub's `gh` reads it. */
export interface PullRequest {
  number: number;
  url: string;
  title: string;
  state: "OPEN" | "CLOSED" | "MERGED";
  isDraft: boolean;
  mergeable: "MERGEABLE" | "CONFLICTING" | "UNKNOWN";
  reviewDecision: "APPROVED" | "CHANGES_REQUESTED" | "REVIEW_REQUIRED" | "";
  headRefName: string;
  baseRefName: string;
  statusCheckRollup: RawCheck[] | null;
}

/** A pull request's checks, each passed, failed, skipped or still running. */
export function checksOf(pr: PullRequest): Check[] {
  return (pr.statusCheckRollup ?? []).map((check) => {
    if (check.__typename === "StatusContext")
      return {
        name: check.context,
        state:
          check.state === "SUCCESS"
            ? "passed"
            : check.state === "PENDING" || check.state === "EXPECTED"
              ? "pending"
              : "failed",
        url: check.targetUrl,
      };
    return {
      name: check.name,
      state:
        check.status !== "COMPLETED"
          ? "pending"
          : check.conclusion === "SUCCESS"
            ? "passed"
            : check.conclusion === "SKIPPED" || check.conclusion === "NEUTRAL"
              ? "skipped"
              : "failed",
      url: check.detailsUrl,
    };
  });
}

const states = { OPEN: "Open", CLOSED: "Closed", MERGED: "Merged" } as const;

/** A pull request in a line: its state, its branches, and what stands in its way. */
export const requestLine = (pr: PullRequest) =>
  [
    pr.isDraft ? "Draft" : states[pr.state],
    `${pr.headRefName} → ${pr.baseRefName}`,
    pr.reviewDecision === "APPROVED" ? "Approved" : "",
    pr.reviewDecision === "CHANGES_REQUESTED" ? "Changes requested" : "",
    pr.mergeable === "CONFLICTING" ? "Conflicts" : "",
  ]
    .filter(Boolean)
    .join(" · ");

/** How its checks went, in a line: those that passed, failed and still run. */
export function checksLine(checks: Check[]) {
  const count = (state: Check["state"]) =>
    checks.filter((check) => check.state === state).length;
  return (
    [
      count("passed") && `${count("passed")} passed`,
      count("failed") && `${count("failed")} failed`,
      count("pending") && `${count("pending")} running`,
    ]
      .filter(Boolean)
      .join(" · ") || "none ran"
  );
}

/** A check's icon and how loud it is. */
export const checkMark: Record<Check["state"], { icon: string; tone: Tone }> = {
  passed: { icon: "circle-check", tone: "success" },
  failed: { icon: "circle-x", tone: "danger" },
  pending: { icon: "circle-dashed", tone: "warning" },
  skipped: { icon: "circle-minus", tone: "muted" },
};

/**
 * Which side of an opened change shows now: one that left its side shows on the other, and
 * one that is no longer changed shows nothing.
 */
export function sideOf(
  changes: Change[],
  open: { path: string; staged: boolean } | undefined,
): { change: Change; staged: boolean } | undefined {
  const change = changes.find((one) => one.path === open?.path);
  if (!change || !open) return undefined;
  const there = open.staged ? isStaged(change) : isUnstaged(change);
  return { change, staged: there ? open.staged : !open.staged };
}
