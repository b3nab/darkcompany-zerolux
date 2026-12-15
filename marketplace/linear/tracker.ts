/**
 * Projects' tracker for Linear, over its GraphQL API: each source is a Linear workspace, its
 * projects the workspace's teams and their tasks the issues, live. What each operation does,
 * with any `fetch`.
 */

export const API = "https://api.linear.app/graphql";

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/**
 * Waits until a time in epoch milliseconds, a second at least: a clock ahead of the service's
 * does not ask again at once.
 */
const pause = (at: number) =>
  new Promise((resolve) =>
    setTimeout(resolve, Math.max((at || 0) - Date.now(), 1000)),
  );

type State = { id: string; name: string; type: string };
type Named = { id: string; name: string };
/** A page of a connection: its nodes, and where the next page starts. */
type Page<T> = {
  nodes: T[];
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
};
const PAGE = "pageInfo { hasNextPage endCursor }";

/** Linear's priorities: 0 none, 1 urgent, 2 high, 3 medium, 4 low. */
const PRIORITY = ["none", "urgent", "high", "medium", "low"];

/** A Linear state as a Projects one: by its type, and "review" in its name. */
export function status(state: { name: string; type: string }) {
  if (state.type === "started" && /review/i.test(state.name))
    return "in_review";
  return (
    {
      triage: "backlog",
      backlog: "backlog",
      unstarted: "todo",
      started: "in_progress",
      completed: "done",
      canceled: "cancelled",
    }[state.type] ?? "backlog"
  );
}

/** The team's state for a Projects one. */
export function stateFor(states: State[], wanted: string) {
  const type = {
    backlog: "backlog",
    todo: "unstarted",
    in_progress: "started",
    in_review: "started",
    done: "completed",
    cancelled: "canceled",
  }[wanted];
  const ofType = states.filter((state) => state.type === type);
  const review = ofType.find((state) => /review/i.test(state.name));
  if (wanted === "in_review" && review) return review.id;
  return (ofType.find((state) => !/review/i.test(state.name)) ?? ofType[0])?.id;
}

/**
 * An issue's fields, its labels 10 to a page (the rest read after it, `whole`): Linear refuses a
 * query over 10,000 points, and a connection counts its children once for each node it asks, 50
 * unless `first` says (https://linear.app/developers/rate-limiting); a page of 250 issues with 50
 * labels each is over 15,000.
 */
const ISSUE = `id identifier title description priority dueDate url createdAt updatedAt
  state { name type } labels(first: 10) { nodes { name } ${PAGE} } assignee { name displayName email }`;
const COMMENT = "id body createdAt user { name displayName }";

interface Issue {
  id: string;
  identifier: string;
  title: string;
  description: string | null;
  priority: number;
  dueDate: string | null;
  url: string;
  createdAt?: string;
  updatedAt?: string;
  state: { name: string; type: string };
  labels: Page<{ name: string }>;
  assignee?: { name?: string; displayName?: string; email?: string } | null;
}

interface Comment {
  id: string;
  body: string;
  createdAt: string;
  user?: { name?: string; displayName?: string } | null;
}

const task = (issue: Issue) => ({
  id: issue.id,
  key: issue.identifier,
  title: issue.title,
  description: issue.description ?? "",
  status: status(issue.state),
  priority: PRIORITY[issue.priority] ?? "none",
  labels: issue.labels.nodes.map((label) => label.name),
  due: issue.dueDate,
  people: issue.assignee
    ? [
        issue.assignee.displayName ||
          issue.assignee.name ||
          issue.assignee.email,
      ]
    : [],
  url: issue.url,
  created_at: issue.createdAt ? Date.parse(issue.createdAt) : null,
  updated_at: issue.updatedAt ? Date.parse(issue.updatedAt) : null,
});

export function operations(key: () => string, call: Fetch = fetch) {
  const ask = async <T>(
    query: string,
    variables: Record<string, unknown> = {},
  ) => {
    if (!key()) throw new Error("Give Linear's API key");
    const send = () =>
      call(API, {
        method: "POST",
        headers: { authorization: key(), "content-type": "application/json" },
        body: JSON.stringify({ query, variables }),
      });
    let response = await send();
    // Past one of Linear's rate limits, 429: "The `Retry-After` header gives the number of
    // seconds to wait before retrying." (https://linear.app/developers/rate-limiting)
    while (response.status === 429 && response.headers.has("retry-after")) {
      await pause(
        Date.now() + Number(response.headers.get("retry-after")) * 1000,
      );
      response = await send();
    }
    const answer = (await response.json().catch(() => ({}))) as {
      data?: T;
      errors?: { message: string }[];
    };
    if (!response.ok || answer.errors?.length || !answer.data) {
      const reason = answer.errors?.[0]?.message ?? String(response.status);
      throw new Error(
        `Linear refused: ${/not found|could not find/i.test(reason) ? "not found" : reason}`,
      );
    }
    return answer.data;
  };
  /**
   * Every node of a connection, from its first page or from one read already: Linear's pages
   * go on from `pageInfo.endCursor` as `after` while `hasNextPage`
   * (https://linear.app/developers/pagination).
   */
  const every = async <D, T>(
    query: string,
    variables: Record<string, unknown>,
    at: (data: D) => Page<T>,
    first?: Page<T>,
  ) => {
    const found: T[] = [];
    let page = first ?? at(await ask<D>(query, variables));
    for (;;) {
      found.push(...page.nodes);
      const after = page.pageInfo.endCursor;
      if (!page.pageInfo.hasNextPage || !after) return found;
      page = at(await ask<D>(query, { ...variables, after }));
    }
  };
  /** An issue with all its labels, those past their first page read after it. */
  const whole = async (issue: Issue): Promise<Issue> => ({
    ...issue,
    labels: {
      ...issue.labels,
      nodes: await every(
        `query($id: String!, $after: String) { issue(id: $id) { labels(after: $after) { nodes { name } ${PAGE} } } }`,
        { id: issue.id },
        (data: { issue: { labels: Page<{ name: string }> } }) =>
          data.issue.labels,
        issue.labels,
      ),
    },
  });
  const states = (team: string) =>
    every(
      `query($team: String!, $after: String) { team(id: $team) { states(after: $after) { nodes { id name type } ${PAGE} } } }`,
      { team },
      (data: { team: { states: Page<State> } }) => data.team.states,
    );
  /** A Projects task's fields as Linear's issue input; a label the team lacks is made in it. */
  const input = async (team: string, given: Record<string, unknown>) => {
    const fields: Record<string, unknown> = {};
    if (typeof given.title === "string") fields.title = given.title;
    if (typeof given.description === "string")
      fields.description = given.description;
    if (typeof given.priority === "string")
      fields.priority = Math.max(0, PRIORITY.indexOf(given.priority));
    if ("due" in given) fields.dueDate = given.due ?? null;
    if (typeof given.status === "string") {
      const state = stateFor(await states(team), given.status);
      if (state) fields.stateId = state;
    }
    if (Array.isArray(given.labels)) {
      // The team's own labels, and the workspace's, which every team has.
      const known = await every(
        `query($filter: IssueLabelFilter, $after: String) { issueLabels(filter: $filter, after: $after) { nodes { id name } ${PAGE} } }`,
        {
          filter: {
            or: [{ team: { id: { eq: team } } }, { team: { null: true } }],
          },
        },
        (data: { issueLabels: Page<Named> }) => data.issueLabels,
      );
      const ids: string[] = [];
      for (const name of given.labels as string[]) {
        let found = known.find(
          (label) => label.name.toLowerCase() === name.toLowerCase(),
        );
        if (!found) {
          found = (
            await ask<{ issueLabelCreate: { issueLabel: Named } }>(
              `mutation($input: IssueLabelCreateInput!) { issueLabelCreate(input: $input) { issueLabel { id name } } }`,
              { input: { name, teamId: team } },
            )
          ).issueLabelCreate.issueLabel;
          known.push(found);
        }
        ids.push(found.id);
      }
      fields.labelIds = [...new Set(ids)];
    }
    return fields;
  };
  return {
    check: async () => {
      const { viewer } = await ask<{ viewer: { email: string } }>(
        `{ viewer { email } }`,
      );
      return { account: viewer.email };
    },
    projects: async () => ({
      projects: (
        await every(
          `query($after: String) { teams(after: $after) { nodes { id name key description } ${PAGE} } }`,
          {},
          (data: {
            teams: Page<{
              id: string;
              name: string;
              key: string;
              description?: string | null;
            }>;
          }) => data.teams,
        )
      ).map((team) => ({
        id: team.id,
        key: team.key,
        name: team.name,
        description: team.description ?? "",
      })),
    }),
    tasks: async (args: { project: string }) => {
      const issues = await every(
        `query($team: String!, $after: String) { team(id: $team) { issues(first: 250, after: $after) { nodes { ${ISSUE} } ${PAGE} } } }`,
        { team: args.project },
        (data: { team: { issues: Page<Issue> } }) => data.team.issues,
      );
      return { tasks: (await Promise.all(issues.map(whole))).map(task) };
    },
    task: async (args: { project: string; task: string }) => {
      const { issue } = await ask<{
        issue: Issue & { comments: Page<Comment> };
      }>(
        `query($id: String!) { issue(id: $id) { ${ISSUE} comments { nodes { ${COMMENT} } ${PAGE} } } }`,
        { id: args.task },
      );
      const comments = await every(
        `query($id: String!, $after: String) { issue(id: $id) { comments(after: $after) { nodes { ${COMMENT} } ${PAGE} } } }`,
        { id: args.task },
        (data: { issue: { comments: Page<Comment> } }) => data.issue.comments,
        issue.comments,
      );
      return {
        ...task(await whole(issue)),
        comments: comments
          .map((comment) => ({
            id: comment.id,
            by: null,
            author: comment.user?.displayName || comment.user?.name || null,
            text: comment.body,
            at: Date.parse(comment.createdAt),
          }))
          .sort((a, b) => a.at - b.at),
      };
    },
    create_task: async (args: {
      project: string;
      task: Record<string, unknown>;
    }) => {
      const created = await ask<{ issueCreate: { issue: Issue } }>(
        `mutation($input: IssueCreateInput!) { issueCreate(input: $input) { issue { ${ISSUE} } } }`,
        {
          input: {
            teamId: args.project,
            ...(await input(args.project, args.task)),
          },
        },
      );
      return task(await whole(created.issueCreate.issue));
    },
    update_task: async (args: {
      project: string;
      task: string;
      changes: Record<string, unknown>;
    }) => {
      const updated = await ask<{ issueUpdate: { issue: Issue } }>(
        `mutation($id: String!, $input: IssueUpdateInput!) { issueUpdate(id: $id, input: $input) { issue { ${ISSUE} } } }`,
        { id: args.task, input: await input(args.project, args.changes) },
      );
      return task(await whole(updated.issueUpdate.issue));
    },
    comment: async (args: { task: string; text: string }) => {
      const made = await ask<{
        commentCreate: { comment: { id: string; createdAt: string } };
      }>(
        `mutation($input: CommentCreateInput!) { commentCreate(input: $input) { comment { id createdAt } } }`,
        { input: { issueId: args.task, body: args.text } },
      );
      return {
        id: made.commentCreate.comment.id,
        by: null,
        author: null,
        text: args.text,
        at: Date.parse(made.commentCreate.comment.createdAt),
      };
    },
    /** Into Linear's trash, where it can be restored. */
    delete_task: async (args: { task: string }) => {
      await ask(`mutation($id: String!) { issueDelete(id: $id) { success } }`, {
        id: args.task,
      });
      return {};
    },
  };
}
