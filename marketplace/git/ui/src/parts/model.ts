import type { Tone } from "@zerolux/ui";

/**
 * A changed path, with git's letters for the index (`staged`) and the working tree
 * (`unstaged`): M, A, D, R, C, T or U; `?` untracked; `.` nothing. Its lines added and
 * removed count both sides.
 */
export interface Change {
  path: string;
  /** Where a renamed or copied file came from. */
  from: string | null;
  staged: string;
  unstaged: string;
  added: number | null;
  removed: number | null;
  binary: boolean;
  conflict: boolean;
}

/** What git is in the middle of, until it goes on or is aborted. */
export type Operation = "merge" | "rebase" | "cherry-pick" | "revert";

/** What was discarded, and can be had back. */
export interface Discarded {
  id: string;
  paths: string[];
  at: number;
}

/** What git sees in the repository holding a session's folder. */
export interface Status {
  /** False in a folder git does not know. */
  repo: boolean;
  /** No commit yet. */
  unborn: boolean;
  /** Whether there is a remote to publish to, fetch and pull from. */
  remote: boolean;
  operation: Operation | null;
  /** The branch checked out; null when HEAD is detached. */
  branch: string | null;
  head: string | null;
  upstream: string | null;
  /** Null when unknown. */
  ahead: number | null;
  behind: number | null;
  /**
   * With commits on both sides, how a pull joins them, as the repository is set: a merge
   * unless it says otherwise; null when it allows only a fast-forward.
   */
  reconcile: Reconcile | null;
  changes: Change[];
  discarded: Discarded[];
}

/** How a pull joins a branch with a remote that went its own way. */
export type Reconcile = "merge" | "rebase";

/** A commit, newest first in the history. */
export interface Commit {
  oid: string;
  short: string;
  subject: string;
  /** The whole message, as git keeps it. */
  message: string;
  author: string;
  /** Seconds since 1970. */
  at: number;
  pushed: boolean;
  merge: boolean;
}

export interface History {
  commits: Commit[];
  more: boolean;
  /** Read as the branch's own commits: the branch they are compared with, if there is one. */
  base?: string | null;
}

/** A file a commit changed. */
export interface CommitFile {
  path: string;
  from: string | null;
  letter: string;
  added: number | null;
  removed: number | null;
}

export interface Branches {
  current: string | null;
  local: {
    name: string;
    upstream: string | null;
    ahead: number | null;
    behind: number | null;
  }[];
  /** As `origin/main`. */
  remote: string[];
}

/** Whether GitHub's `gh` is there to read and open pull requests. */
export type Gh = "ok" | "missing" | "signed_out";

/** In the next commit: all of a file, none of it, or a part. */
export type Included = boolean | "mixed";

/** What of a change is in the next commit, as git's index holds it. */
export const included = (change: Change): Included =>
  change.staged === "." ? false : change.unstaged === "." ? true : "mixed";

/** The changes that can go in a commit: a conflict cannot until it is resolved. */
export const committable = (changes: Change[]) =>
  changes.filter((change) => !change.conflict);

/** All the changes in the next commit, none, or some. */
export function allIncluded(changes: Change[]): Included {
  const all = committable(changes).map(included);
  return all.every((one) => one === true)
    ? true
    : all.every((one) => one === false)
      ? false
      : "mixed";
}

/** How many changes the next commit holds, wholly or in part. */
export const inCommit = (changes: Change[]) =>
  committable(changes).filter((change) => included(change) !== false).length;

/**
 * A change's letter as the commit sees it: what the index holds, else what the working tree
 * does; a file git does not track yet is one the commit adds.
 */
export function shownLetter(change: Change) {
  const letter = change.staged === "." ? change.unstaged : change.staged;
  return letter === "?" ? "A" : letter;
}

/** How loud a letter is: what was added, what was lost, and the rest. */
export const letterTone = (letter: string): Tone =>
  letter === "A" ? "success" : letter === "D" ? "danger" : "warning";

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

/** Lines added and removed, as `+12 −3`; nothing for a file with none counted. */
export function lines(added: number | null, removed: number | null) {
  return [added ? `+${added}` : "", removed ? `−${removed}` : ""]
    .filter(Boolean)
    .join(" ");
}

/** How long ago, short: `now`, `12m`, `3h`, `2d`, then the day. */
export function ago(seconds: number, now = Date.now()) {
  const minutes = Math.floor((now / 1000 - seconds) / 60);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)}h`;
  if (minutes < 7 * 24 * 60) return `${Math.floor(minutes / (24 * 60))}d`;
  return new Date(seconds * 1000).toISOString().slice(0, 10);
}

/** What an operation in progress is doing, its way on and its way out. */
export const operations: Record<
  Operation,
  { doing: string; next: string; abort: string }
> = {
  merge: { doing: "Merging", next: "Commit merge", abort: "Abort merge" },
  rebase: { doing: "Rebasing", next: "Continue rebase", abort: "Abort rebase" },
  "cherry-pick": {
    doing: "Cherry-picking",
    next: "Continue cherry-pick",
    abort: "Abort cherry-pick",
  },
  revert: {
    doing: "Reverting",
    next: "Continue revert",
    abort: "Abort revert",
  },
};

/** The branches a pull request goes into, where none is opened from. */
export const isBase = (branch: string) =>
  branch === "main" || branch === "master";

/** The one thing to do next, at the foot of the view. */
export type Next =
  | { kind: "continue"; operation: Operation; left: number }
  | { kind: "commit"; files: number; all: boolean }
  | { kind: "pull"; commits: number; reconcile: Reconcile | null }
  | { kind: "publish" }
  | { kind: "push"; commits: number }
  | { kind: "request" };

/**
 * What comes next, in order: finish what git is in the middle of; commit what changed (what is
 * in the commit, or all of it when nothing is); take what the remote has; publish the branch;
 * push it; open its pull request. Nothing once all is done, on a detached HEAD, or with no
 * remote to publish to.
 */
export function nextStep(
  status: Status,
  request: { open: boolean; gh: Gh } | undefined,
): Next | undefined {
  if (status.operation)
    return {
      kind: "continue",
      operation: status.operation,
      left: status.changes.filter((change) => change.conflict).length,
    };
  const changes = committable(status.changes);
  if (changes.length) {
    const chosen = inCommit(changes);
    return chosen
      ? { kind: "commit", files: chosen, all: false }
      : { kind: "commit", files: changes.length, all: true };
  }
  if (!status.branch || status.unborn) return undefined;
  if (status.behind)
    return {
      kind: "pull",
      commits: status.behind,
      reconcile: status.reconcile ?? null,
    };
  if (!status.upstream) return status.remote ? { kind: "publish" } : undefined;
  if (status.ahead) return { kind: "push", commits: status.ahead };
  if (request?.gh === "ok" && !request.open && !isBase(status.branch))
    return { kind: "request" };
  return undefined;
}

/** A part of a file's changes, on the side of the index it is on, as the actions name it. */
export interface Side {
  staged: boolean;
  /** Its place among its side's parts. */
  hunk: number;
  header: string;
}

/** A patch's parts, each its `@@` line and the lines under it. */
function hunks(patch: string) {
  const found: { header: string; lines: string[]; at: number }[] = [];
  const binary: string[] = [];
  let current: { header: string; lines: string[]; at: number } | undefined;
  for (const line of patch.split("\n")) {
    if (line.startsWith("@@")) {
      current = {
        header: line,
        lines: [],
        at: Number(/^@@ -(\d+)/.exec(line)?.[1] ?? 0),
      };
      found.push(current);
    } else if (line.startsWith("diff --git ")) current = undefined;
    else if (current) current.lines.push(line);
    else if (line.startsWith("Binary files ")) binary.push(line);
  }
  return { found, binary };
}

/**
 * A file's changes in the commit and out of it as one patch, its parts where they are in the
 * file, so a part staged stays in its place; and each part's side, by its place in that patch.
 */
export function joinParts(staged: string, unstaged: string) {
  const sides = [true, false].flatMap((isStaged) => {
    const { found } = hunks(isStaged ? staged : unstaged);
    return found.map((part, hunk) => ({
      ...part,
      side: { staged: isStaged, hunk, header: part.header },
    }));
  });
  sides.sort(
    (a, b) => a.at - b.at || Number(b.side.staged) - Number(a.side.staged),
  );
  const binary = [...hunks(staged).binary, ...hunks(unstaged).binary];
  return {
    patch: [
      ...binary.slice(0, 1),
      ...sides.flatMap((part) => [part.header, ...part.lines]),
    ].join("\n"),
    sides: sides.map((part) => part.side),
  };
}

/** The file before or after the open one, among those shown; none past either end. */
export function stepFile(paths: string[], open: string, by: -1 | 1) {
  const at = paths.indexOf(open);
  return at < 0 ? undefined : paths[at + by];
}

/**
 * A history whole, from its first page: each next page read from the last commit of the one
 * before, while there are more.
 */
export async function everyPage(
  first: History,
  next: (after: string) => Promise<History>,
): Promise<History> {
  const commits = [...first.commits];
  let page = first;
  while (page.more && page.commits.length) {
    page = await next(page.commits.at(-1)!.oid);
    commits.push(...page.commits);
  }
  return { ...first, commits, more: false };
}

/**
 * A pull request's title and description from the branch's own commits, the newest first in
 * `commits`: the title is the first one made; the description lists them all, when there are
 * more than one. A merge of another branch into it is not its own words.
 */
export function requestDraft(commits: Commit[]) {
  const oldest = commits.filter((commit) => !commit.merge).reverse();
  return {
    title: oldest[0]?.subject ?? "",
    body:
      oldest.length > 1
        ? oldest.map((commit) => `- ${commit.subject}`).join("\n")
        : "",
  };
}

/**
 * A commit's body, line by line, as git reads it from the whole message: what follows the
 * subject, its first lines up to a blank one, and the blank lines after them.
 */
export function bodyLines(message: string) {
  const lines = message.trimEnd().split(/\r?\n/);
  const blank = (at: number) => !lines[at]?.trim();
  let at = 0;
  while (at < lines.length && blank(at)) at++;
  while (at < lines.length && !blank(at)) at++;
  while (at < lines.length && blank(at)) at++;
  return lines.slice(at);
}

/** Whose a commit is, by the author's name: a person or an agent of the workspace, or neither. */
export const authorOf = <T extends { name: string }>(
  author: string,
  actors: T[],
) => actors.find((actor) => actor.name.toLowerCase() === author.toLowerCase());

/** What the session's agent is asked, as the person's words. */
export const asks = {
  commit:
    "Commit the changes in this repository, with a message that says what they do.",
  resolve: (operation: Operation, paths: string[]) =>
    `Resolve the conflicts of the ${operation} in progress in ${paths.join(", ")}, keeping what both sides meant, then stage those files.`,
  fix: (check: Check) =>
    `The check "${check.name}" failed on this branch's pull request${check.url ? ` (${check.url})` : ""}. Find out why and fix it.`,
};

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

/** The branch's pull request, if any, and whether `gh` can read one. */
export interface RequestRead {
  pull_request: PullRequest | null;
  gh: Gh;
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

/** A pull request's state, as a badge says it, and how loud. */
export const requestState = (pr: PullRequest): { label: string; tone: Tone } =>
  pr.isDraft && pr.state === "OPEN"
    ? { label: "Draft", tone: "muted" }
    : pr.state === "OPEN"
      ? { label: "Open", tone: "success" }
      : pr.state === "MERGED"
        ? { label: "Merged", tone: "agent" }
        : { label: "Closed", tone: "muted" };

/** What stands in a pull request's way, or speaks for it, as badges. */
export const requestNotes = (pr: PullRequest) =>
  [
    pr.reviewDecision === "APPROVED" ? "Approved" : "",
    pr.reviewDecision === "CHANGES_REQUESTED" ? "Changes requested" : "",
    pr.reviewDecision === "REVIEW_REQUIRED" ? "Review required" : "",
    pr.mergeable === "CONFLICTING" ? "Conflicts" : "",
  ].filter(Boolean);

/** How many checks are in each state, in the order they are said. */
export function checkCounts(checks: Check[]) {
  return (["passed", "failed", "pending"] as const)
    .map((state) => ({
      state,
      count: checks.filter((check) => check.state === state).length,
    }))
    .filter((one) => one.count);
}

/** A check's icon, how loud it is, and how its count is said. */
export const checkMark: Record<
  Check["state"],
  { icon: string; tone: Tone; word: string }
> = {
  passed: { icon: "circle-check", tone: "success", word: "passed" },
  failed: { icon: "circle-x", tone: "danger", word: "failed" },
  pending: { icon: "circle-dashed", tone: "warning", word: "running" },
  skipped: { icon: "circle-minus", tone: "muted", word: "skipped" },
};

/**
 * What a discard put aside, from its result: the record itself, or the last of the list it
 * is added to.
 */
export function discardedOf(result: unknown): Discarded | undefined {
  const given = (result as { discarded?: Discarded | Discarded[] } | null)
    ?.discarded;
  return Array.isArray(given) ? given.at(-1) : given;
}

/** A discard kept to have back, as the view says it. */
export interface Put extends Discarded {
  said: string;
}

/** What the view said of the discards it made, as a draft keeps it: a list, or the last alone. */
function saidOf(kept: string) {
  try {
    return ([JSON.parse(kept)].flat() as (Partial<Put> | null)[]).filter(
      (one): one is Pick<Put, "id" | "said"> =>
        typeof one?.id === "string" && typeof one.said === "string",
    );
  } catch {
    return [];
  }
}

/**
 * Every discard still kept, newest first as git lists them, each said as the view said it
 * where it was made here, else by its files' names.
 */
export function asideOf(discarded: Discarded[], kept: string): Put[] {
  const said = saidOf(kept);
  return discarded.map((record) => ({
    ...record,
    said:
      said.find((one) => one.id === record.id)?.said ??
      record.paths.map((path) => split(path).name).join(", "),
  }));
}

/** What the view said of its discards, for a draft: a new one's words, and those still kept. */
export function keepSaid(
  kept: string,
  put: Pick<Put, "id" | "said">,
  discarded: Discarded[],
) {
  return JSON.stringify([
    ...saidOf(kept).filter((one) =>
      discarded.some((record) => record.id === one.id),
    ),
    { id: put.id, said: put.said },
  ]);
}
