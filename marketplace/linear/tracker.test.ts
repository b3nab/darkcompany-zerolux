import { expect, test } from "bun:test";
import { API, operations, stateFor, status } from "./tracker.ts";

const STATES = [
  { id: "s-backlog", name: "Backlog", type: "backlog" },
  { id: "s-todo", name: "Todo", type: "unstarted" },
  { id: "s-doing", name: "In Progress", type: "started" },
  { id: "s-review", name: "In Review", type: "started" },
  { id: "s-done", name: "Done", type: "completed" },
  { id: "s-cancel", name: "Canceled", type: "canceled" },
];

/** Linear's Relay pages: `first` nodes, 50 unless asked, on from the cursor given as `after`. */
const page = <T>(all: T[], after?: string | null, first = 50) => {
  const at = Number(after ?? 0);
  return {
    nodes: all.slice(at, at + first),
    pageInfo: {
      hasNextPage: at + first < all.length,
      endCursor: String(at + first),
    },
  };
};

/**
 * A query's complexity as Linear counts it (https://linear.app/developers/rate-limiting): "Each
 * property is 0.1 point, each object is 1 point", and "any connection multiplies its children's
 * points based on the given pagination argument, or the default 50", here all of them, its
 * `pageInfo` too. Counted in tenths, rounded up.
 */
function complexity(query: string) {
  const tokens =
    query.slice(query.indexOf("{")).match(/\w+|\([^)]*\)|[{}]/g) ?? [];
  let at = 0;
  // A selection's tenths, and whether it is a connection's: one with `nodes`.
  const selection = () => {
    let tenths = 0;
    let nodes = false;
    at++;
    while (at < tokens.length && tokens[at] !== "}") {
      const name = tokens[at++];
      const args = tokens[at]?.startsWith("(") ? tokens[at++]! : "";
      nodes ||= name === "nodes";
      if (tokens[at] !== "{") {
        tenths += 1;
        continue;
      }
      const inner = selection();
      tenths += inner.nodes
        ? Number(/first: (\d+)/.exec(args)?.[1] ?? 50) * inner.tenths
        : 10 + inner.tenths;
    }
    at++;
    return { tenths, nodes };
  };
  return Math.ceil(selection().tenths / 10);
}

/** Linear, which refuses a query over 10,000 points: "Your query will always get rejected". */
const capped =
  (call: (url: string, init?: RequestInit) => Promise<Response>) =>
  (url: string, init: RequestInit = {}) =>
    complexity(JSON.parse(String(init.body)).query) > 10_000
      ? Promise.resolve(
          Response.json(
            { errors: [{ message: "Query too complex" }] },
            { status: 400 },
          ),
        )
      : call(url, init);

test("the fake Linear counts a query's points as Linear's own examples do", () => {
  expect(complexity(`query { user(id: "me") { name } }`)).toBe(2);
  const issues = (first: string) =>
    `query { user(id: "me") { createdIssues${first} { nodes { id title createdAt } } } }`;
  expect(complexity(issues(""))).toBe(66);
  expect(complexity(issues("(first: 10)"))).toBe(14);
});

test("Linear's states and Projects' map both ways", () => {
  expect(status({ name: "In Review", type: "started" })).toBe("in_review");
  expect(status({ name: "Triage", type: "triage" })).toBe("backlog");
  expect(stateFor(STATES, "in_review")).toBe("s-review");
  expect(stateFor(STATES, "in_progress")).toBe("s-doing");
  expect(stateFor(STATES, "done")).toBe("s-done");
});

const ISSUE = {
  id: "I1",
  identifier: "ENG-1",
  title: "CI",
  description: null,
  priority: 2,
  dueDate: "2026-11-01",
  url: "https://linear.app/x/ENG-1",
  updatedAt: "2026-10-22T10:00:00Z",
  state: { name: "In Review", type: "started" },
  labels: page([{ name: "ci" }]),
  assignee: { displayName: "ben" },
};

test("a workspace's issues are read live, created, changed, commented on and deleted there", async () => {
  const asked: { query: string; variables: Record<string, any> }[] = [];
  const call = async (url: string, init: RequestInit = {}) => {
    expect(url).toBe(API);
    expect(new Headers(init.headers).get("authorization")).toBe("lin_key");
    const body = JSON.parse(String(init.body));
    asked.push(body);
    const q: string = body.query;
    if (q.includes("viewer"))
      return Response.json({ data: { viewer: { email: "ben@example.com" } } });
    if (q.includes("teams"))
      return Response.json({
        data: { teams: page([{ id: "T", name: "Eng", key: "ENG" }]) },
      });
    if (q.includes("states"))
      return Response.json({ data: { team: { states: page(STATES) } } });
    if (q.includes("issueLabels"))
      return Response.json({
        data: { issueLabels: page([{ id: "L1", name: "ci" }]) },
      });
    if (q.includes("issueLabelCreate"))
      return Response.json({
        data: {
          issueLabelCreate: {
            issueLabel: { id: "L2", name: body.variables.input.name },
          },
        },
      });
    if (q.includes("issues(first"))
      return Response.json({
        data: {
          team: {
            issues: {
              nodes: [ISSUE],
              pageInfo: { hasNextPage: false, endCursor: null },
            },
          },
        },
      });
    if (q.includes("issue(id"))
      return body.variables.id === "GONE"
        ? Response.json({ errors: [{ message: "Entity not found: Issue" }] })
        : Response.json({
            data: {
              issue: {
                ...ISSUE,
                comments: page([
                  {
                    id: "C1",
                    body: "Looks good",
                    createdAt: "2026-10-22T09:00:00Z",
                    user: { name: "Ana" },
                  },
                ]),
              },
            },
          });
    if (q.includes("issueCreate"))
      return Response.json({
        data: {
          issueCreate: { issue: { ...ISSUE, id: "I2", identifier: "ENG-2" } },
        },
      });
    if (q.includes("issueUpdate"))
      return Response.json({ data: { issueUpdate: { issue: ISSUE } } });
    if (q.includes("commentCreate"))
      return Response.json({
        data: {
          commentCreate: {
            comment: { id: "C2", createdAt: "2026-10-22T11:00:00Z" },
          },
        },
      });
    if (q.includes("issueDelete"))
      return Response.json({ data: { issueDelete: { success: true } } });
    throw new Error(`unexpected ${q}`);
  };
  const linear = operations(() => "lin_key", capped(call));
  expect(await linear.check()).toEqual({ account: "ben@example.com" });
  expect((await linear.projects()).projects).toEqual([
    { id: "T", key: "ENG", name: "Eng", description: "" },
  ]);
  const [task] = (await linear.tasks({ project: "T" })).tasks;
  expect(task).toMatchObject({
    id: "I1",
    key: "ENG-1",
    status: "in_review",
    priority: "high",
    labels: ["ci"],
    people: ["ben"],
  });
  expect((await linear.task({ project: "T", task: "I1" })).comments).toEqual([
    expect.objectContaining({ author: "Ana", text: "Looks good" }),
  ]);
  const created = await linear.create_task({
    project: "T",
    task: {
      title: "Docs",
      status: "todo",
      priority: "urgent",
      labels: ["CI", "unknown"],
    },
  });
  expect(created.key).toBe("ENG-2");
  const create = asked.find((body) => body.query.includes("issueCreate"))!;
  expect(create.variables.input).toEqual({
    teamId: "T",
    title: "Docs",
    priority: 1,
    stateId: "s-todo",
    labelIds: ["L1", "L2"],
  });
  await linear.update_task({
    project: "T",
    task: "I1",
    changes: { status: "done" },
  });
  expect(
    asked.find((body) => body.query.includes("issueUpdate"))!.variables,
  ).toEqual({
    id: "I1",
    input: { stateId: "s-done" },
  });
  await linear.comment({ task: "I1", text: "Shipped" });
  await linear.delete_task({ task: "I1" });
  await expect(linear.task({ project: "T", task: "GONE" })).rejects.toThrow();
});

/** A workspace larger than a page: 60 teams, 2600 issues, one with 60 labels and 120 comments. */
function large() {
  const teams = Array.from({ length: 60 }, (_, n) => ({
    id: `T${n}`,
    name: `Team ${n}`,
    key: `T${n}`,
  }));
  const issues = Array.from({ length: 2600 }, (_, n) => ({
    ...ISSUE,
    id: `I${n}`,
    identifier: `ENG-${n}`,
  }));
  const labels = Array.from({ length: 60 }, (_, n) => ({ name: `area ${n}` }));
  const comments = Array.from({ length: 120 }, (_, n) => ({
    id: `C${n}`,
    body: `Note ${n}`,
    createdAt: new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString(),
    user: { name: "Ana" },
  }));
  const labelsOf = (id: string) => (id === "I7" ? labels : ISSUE.labels.nodes);
  // An issue with the first page of its labels, as many as the query asks.
  const shown = (issue: (typeof issues)[number], query: string) => ({
    ...issue,
    labels: page(
      labelsOf(issue.id),
      null,
      Number(/labels\(first: (\d+)/.exec(query)?.[1] ?? 50),
    ),
  });
  const call = async (_url: string, init: RequestInit = {}) => {
    const { query, variables } = JSON.parse(String(init.body));
    const after = variables.after;
    if (query.includes("teams"))
      return Response.json({ data: { teams: page(teams, after) } });
    if (query.includes("issues(")) {
      const first = Number(/issues\(first: (\d+)/.exec(query)?.[1] ?? 50);
      const found = page(issues, after, first);
      return Response.json({
        data: {
          team: {
            issues: {
              ...found,
              nodes: found.nodes.map((issue) => shown(issue, query)),
            },
          },
        },
      });
    }
    if (query.includes("comments(after"))
      return Response.json({
        data: { issue: { comments: page(comments, after) } },
      });
    if (query.includes("labels(after"))
      return Response.json({
        data: { issue: { labels: page(labelsOf(variables.id), after) } },
      });
    if (query.includes("issue(id")) {
      const found = issues.find((issue) => issue.id === variables.id)!;
      return Response.json({
        data: { issue: { ...shown(found, query), comments: page(comments) } },
      });
    }
    throw new Error(`unexpected ${query}`);
  };
  return {
    teams,
    issues,
    labels,
    comments,
    linear: operations(() => "lin_key", capped(call)),
  };
}

test("every team is a project, past the first page", async () => {
  const { teams, linear } = large();
  const { projects } = await linear.projects();
  expect(projects).toHaveLength(teams.length);
  expect(projects.map((project) => project.id)).toEqual(
    teams.map((team) => team.id),
  );
});

test("a team's issues are read to their last page", async () => {
  const { issues, linear } = large();
  const { tasks } = await linear.tasks({ project: "T0" });
  expect(tasks).toHaveLength(issues.length);
  expect(tasks.map((task) => task.id)).toEqual(issues.map((issue) => issue.id));
});

test("an issue's labels are read past their first page", async () => {
  const { labels, linear } = large();
  const { tasks } = await linear.tasks({ project: "T0" });
  const names = labels.map((label) => label.name);
  expect(tasks.find((task) => task.id === "I7")!.labels).toEqual(names);
  expect((await linear.task({ project: "T0", task: "I7" })).labels).toEqual(
    names,
  );
});

test("every comment of an issue is read, the oldest first", async () => {
  const { comments, linear } = large();
  const read = await linear.task({ project: "T0", task: "I7" });
  expect(read.comments).toHaveLength(comments.length);
  expect(read.comments.map((comment) => comment.id)).toEqual(
    comments.map((comment) => comment.id),
  );
});

test("states and labels past the first page are found, the workspace's labels too, and one the team lacks is made in it", async () => {
  const states = [
    ...Array.from({ length: 55 }, (_, n) => ({
      id: `s${n}`,
      name: `Stage ${n}`,
      type: "started",
    })),
    { id: "s-todo", name: "Todo", type: "unstarted" },
  ];
  const labels: { id: string; name: string; team: { id: string } | null }[] = [
    ...Array.from({ length: 55 }, (_, n) => ({
      id: `L${n}`,
      name: `area ${n}`,
      team: { id: "T" },
    })),
    { id: "L-ci", name: "ci", team: { id: "T" } },
    { id: "L-bug", name: "Bug", team: null },
    { id: "L-ops", name: "ops", team: { id: "U" } },
  ];
  const asked: { query: string; variables: Record<string, any> }[] = [];
  const call = async (_url: string, init: RequestInit = {}) => {
    const body = JSON.parse(String(init.body));
    asked.push(body);
    const { query, variables } = body;
    if (query.includes("states"))
      return Response.json({
        data: { team: { states: page(states, variables.after) } },
      });
    if (query.includes("issueLabelCreate")) {
      const made = {
        id: `made-${labels.length}`,
        name: variables.input.name,
        team: { id: variables.input.teamId },
      };
      labels.push(made);
      return Response.json({
        data: { issueLabelCreate: { issueLabel: made } },
      });
    }
    if (query.includes("issueCreate") || query.includes("issueUpdate")) {
      const done = query.includes("issueCreate")
        ? "issueCreate"
        : "issueUpdate";
      return Response.json({
        data: { [done]: { issue: { ...ISSUE, labels: page([]) } } },
      });
    }
    // The labels the filter asks for, as Linear applies it: a team's, or the workspace's.
    if (query.includes("issueLabels")) {
      const wanted = (label: (typeof labels)[number]) =>
        variables.filter.or.some((clause: any) =>
          clause.team.null
            ? label.team === null
            : label.team?.id === clause.team.id.eq,
        );
      return Response.json({
        data: { issueLabels: page(labels.filter(wanted), variables.after) },
      });
    }
    // A team's own labels.
    if (query.includes("labels"))
      return Response.json({
        data: {
          team: {
            labels: page(
              labels.filter((label) => label.team?.id === variables.team),
              variables.after,
            ),
          },
        },
      });
    throw new Error(`unexpected ${query}`);
  };
  const linear = operations(() => "lin_key", capped(call));
  await linear.create_task({
    project: "T",
    task: {
      title: "Docs",
      status: "todo",
      labels: ["CI", "bug", "ops", "docs", "Docs"],
    },
  });
  expect(
    asked.find((body) => body.query.includes("issueCreate"))!.variables.input,
  ).toEqual({
    teamId: "T",
    title: "Docs",
    stateId: "s-todo",
    labelIds: ["L-ci", "L-bug", "made-58", "made-59"],
  });
  expect(
    asked
      .filter((body) => body.query.includes("issueLabelCreate"))
      .map((body) => body.variables.input),
  ).toEqual([
    { name: "ops", teamId: "T" },
    { name: "docs", teamId: "T" },
  ]);
  await linear.update_task({
    project: "T",
    task: "I1",
    changes: { labels: ["ci", "docs"] },
  });
  expect(
    asked.find((body) => body.query.includes("issueUpdate"))!.variables.input,
  ).toEqual({ labelIds: ["L-ci", "made-59"] });
});

test("past one of Linear's rate limits, a request is asked again after the seconds it says", async () => {
  const teams = Array.from({ length: 60 }, (_, n) => ({
    id: `T${n}`,
    name: `Team ${n}`,
    key: `T${n}`,
  }));
  let asked = 0;
  const call = async (_url: string, init: RequestInit = {}) => {
    // The second request is one too many for now.
    if (++asked === 2)
      return Response.json(
        {
          errors: [
            { message: "Rate limit", extensions: { code: "RATELIMITED" } },
          ],
        },
        { status: 429, headers: { "retry-after": "0" } },
      );
    const { variables } = JSON.parse(String(init.body));
    return Response.json({ data: { teams: page(teams, variables.after) } });
  };
  const linear = operations(() => "lin_key", capped(call));
  const { projects } = await linear.projects();
  expect(projects.map((project) => project.id)).toEqual(
    teams.map((team) => team.id),
  );
  expect(asked).toBe(3);
});
