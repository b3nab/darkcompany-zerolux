import { expect, test } from "bun:test";
import { operations, plain, stateFor, status, web } from "./tracker.ts";

const STATES = [
  { id: "s1", name: "Backlog", group: "backlog" },
  { id: "s2", name: "Todo", group: "unstarted" },
  { id: "s3", name: "In Progress", group: "started" },
  { id: "s4", name: "In Review", group: "started" },
  { id: "s5", name: "Done", group: "completed" },
];

test("Plane's state groups and Projects' states map both ways", () => {
  expect(status({ name: "In Review", group: "started" })).toBe("in_review");
  expect(status(undefined)).toBe("backlog");
  expect(stateFor(STATES, "in_review")).toBe("s4");
  expect(stateFor(STATES, "todo")).toBe("s2");
  expect(plain("<p>a &amp; b<br>c</p>")).toBe("a & b\nc");
  expect(web("https://api.plane.so")).toBe("https://app.plane.so");
  expect(web("https://plane.example.com/")).toBe("https://plane.example.com");
});

test("a workspace's work items are read live, created, changed, commented on and deleted there", async () => {
  const sent: { url: string; method: string; body?: any }[] = [];
  const labels = [{ id: "l1", name: "ui" }];
  const call = async (url: string, init: RequestInit = {}) => {
    expect(new Headers(init.headers).get("x-api-key")).toBe("k");
    const method = init.method ?? "GET";
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    sent.push({ url, method, body });
    const path = url
      .replace("https://plane.example.com/api/v1/workspaces/acme", "")
      .split("?")[0]!;
    if (path === "https://plane.example.com/api/v1/users/me/")
      return Response.json({ email: "ben@example.com" });
    if (path === "/projects/")
      return Response.json({
        results: [{ id: "P", name: "Web", identifier: "WEB" }],
      });
    if (path === "/projects/P/")
      return Response.json({ id: "P", name: "Web", identifier: "WEB" });
    if (path === "/projects/P/states/")
      return Response.json({ results: STATES });
    if (path === "/projects/P/labels/" && method === "POST") {
      labels.push({ id: "l2", name: body.name });
      return Response.json({ id: "l2", name: body.name });
    }
    if (path === "/projects/P/labels/")
      return Response.json({ results: labels });
    if (path === "/members/")
      return Response.json([{ id: "u1", display_name: "Ben" }]);
    const item = {
      id: "W1",
      name: body?.name ?? "CI",
      description_stripped: "Set it up",
      priority: "high",
      state: "s4",
      target_date: "2026-11-01",
      sequence_id: 7,
      labels: ["l1"],
      assignees: ["u1"],
      updated_at: "2026-10-22T10:00:00Z",
    };
    if (path === "/projects/P/issues/" && method === "GET")
      return Response.json({ results: [item] });
    if (path === "/projects/P/issues/" && method === "POST")
      return Response.json({ ...item, id: "W2", sequence_id: 8 });
    if (path === "/projects/P/issues/W1/" && method === "DELETE")
      return new Response(null, { status: 204 });
    if (path === "/projects/P/issues/W1/") return Response.json(item);
    if (path === "/projects/P/issues/W1/comments/" && method === "POST")
      return Response.json({ id: "c2", created_at: "2026-10-22T11:00:00Z" });
    if (path === "/projects/P/issues/W1/comments/")
      return Response.json({
        results: [
          {
            id: "c1",
            comment_stripped: "Looks good",
            actor_detail: { display_name: "Ana" },
            created_at: "2026-10-22T09:00:00Z",
          },
        ],
      });
    if (path === "/projects/P/issues/MISSING/")
      return new Response(null, { status: 404 });
    throw new Error(`unexpected ${method} ${url}`);
  };
  const plane = operations(
    () => ({ base_url: "https://plane.example.com", workspace: "acme" }),
    () => "k",
    call,
  );
  expect(await plane.check()).toEqual({ account: "ben@example.com" });
  expect((await plane.projects()).projects[0]).toMatchObject({
    id: "P",
    key: "WEB",
    name: "Web",
  });
  const [task] = (await plane.tasks({ project: "P" })).tasks;
  expect(task).toMatchObject({
    id: "W1",
    key: "WEB-7",
    title: "CI",
    status: "in_review",
    priority: "high",
    labels: ["ui"],
    people: ["Ben"],
    due: "2026-11-01",
    url: "https://plane.example.com/acme/browse/WEB-7/",
  });
  const read = await plane.task({ project: "P", task: "W1" });
  expect(read.comments).toEqual([
    expect.objectContaining({ author: "Ana", text: "Looks good" }),
  ]);
  const created = await plane.create_task({
    project: "P",
    task: { title: "Docs", status: "todo", labels: ["ui", "docs"], due: null },
  });
  expect(created.key).toBe("WEB-8");
  const posted = sent.find(
    (call) => call.method === "POST" && call.url.endsWith("/issues/"),
  )!;
  expect(posted.body).toMatchObject({
    name: "Docs",
    state: "s2",
    labels: ["l1", "l2"],
    target_date: null,
  });
  await plane.update_task({
    project: "P",
    task: "W1",
    changes: { status: "done" },
  });
  expect(sent.find((call) => call.method === "PATCH")!.body).toEqual({
    state: "s5",
  });
  await plane.comment({ project: "P", task: "W1", text: "a <b>" });
  expect(
    sent.find(
      (call) => call.method === "POST" && call.url.endsWith("/comments/"),
    )!.body,
  ).toEqual({
    comment_html: "<p>a &lt;b&gt;</p>",
  });
  await plane.delete_task({ project: "P", task: "W1" });
  await expect(plane.task({ project: "P", task: "MISSING" })).rejects.toThrow();
});

/** Plane's cursor pages: `per_page` at a time, the next cursor while more follow. */
const paged = (all: unknown[], url: string) => {
  const query = new URL(url).searchParams;
  const size = Number(query.get("per_page"));
  const at = Number(query.get("cursor")?.split(":")[1] ?? 0);
  return Response.json({
    results: all.slice(at * size, (at + 1) * size),
    next_cursor: `${size}:${at + 1}:0`,
    next_page_results: (at + 1) * size < all.length,
  });
};

const ITEM = {
  id: "W1",
  name: "CI",
  priority: "none",
  state: "s2",
  target_date: null,
  sequence_id: 7,
};

test("work items and comments are read to their last page, a hundred a page", async () => {
  const items = Array.from({ length: 2150 }, (_, n) => ({
    ...ITEM,
    id: `W${n}`,
    sequence_id: n,
  }));
  const comments = Array.from({ length: 2150 }, (_, n) => ({
    id: `c${n}`,
    comment_stripped: `Note ${n}`,
    created_at: new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString(),
  }));
  const asked: string[] = [];
  const call = async (url: string) => {
    asked.push(url);
    const path = new URL(url).pathname.replace("/api/v1/workspaces/acme", "");
    if (path === "/projects/P/")
      return Response.json({ id: "P", name: "Web", identifier: "WEB" });
    if (path === "/projects/P/states/") return paged(STATES, url);
    if (path === "/projects/P/labels/") return paged([], url);
    if (path === "/members/") return Response.json([]);
    if (path === "/projects/P/issues/") return paged(items, url);
    if (path === "/projects/P/issues/W1/") return Response.json(items[1]);
    if (path === "/projects/P/issues/W1/comments/") return paged(comments, url);
    throw new Error(`unexpected ${url}`);
  };
  const plane = operations(
    () => ({ base_url: "https://plane.example.com", workspace: "acme" }),
    () => "k",
    call,
  );
  const { tasks } = await plane.tasks({ project: "P" });
  expect(tasks).toHaveLength(items.length);
  expect(tasks.map((task) => task.id)).toEqual(items.map((item) => item.id));
  const read = await plane.task({ project: "P", task: "W1" });
  expect(read.comments).toHaveLength(comments.length);
  expect(read.comments.map((comment) => comment.id)).toEqual(
    comments.map((comment) => comment.id),
  );
  const lists = asked.filter((url) => url.includes("per_page="));
  expect(lists.every((url) => url.includes("per_page=100"))).toBe(true);
});

test("a description is written only when its text changed, so what Plane keeps beside the text stays", async () => {
  const patched: Record<string, unknown>[] = [];
  // Plane's API gives the HTML alone, not its stripped text.
  const item = {
    ...ITEM,
    description_html:
      '<p>Set it <a href="https://example.com/ci">up</a></p>\n<img src="https://example.com/ci.png">',
  };
  const call = async (url: string, init: RequestInit = {}) => {
    const path = new URL(url).pathname.replace("/api/v1/workspaces/acme", "");
    if (path === "/projects/P/")
      return Response.json({ id: "P", name: "Web", identifier: "WEB" });
    if (path === "/projects/P/states/")
      return Response.json({ results: STATES });
    if (path === "/projects/P/labels/") return Response.json({ results: [] });
    if (path === "/members/") return Response.json([]);
    if (path === "/projects/P/issues/")
      return Response.json({ results: [item] });
    if (path === "/projects/P/issues/W1/" && init.method === "PATCH") {
      const body = JSON.parse(String(init.body));
      patched.push(body);
      return Response.json({ ...item, ...body });
    }
    if (path === "/projects/P/issues/W1/") return Response.json(item);
    throw new Error(`unexpected ${init.method ?? "GET"} ${url}`);
  };
  const plane = operations(
    () => ({ base_url: "https://plane.example.com", workspace: "acme" }),
    () => "k",
    call,
  );
  // The text an agent read, sent back as Projects passes it on: without the spaces around it.
  const [read] = (await plane.tasks({ project: "P" })).tasks;
  const same = read!.description.trim();
  await plane.update_task({
    project: "P",
    task: "W1",
    changes: { title: "Ship CI", description: same },
  });
  await plane.update_task({
    project: "P",
    task: "W1",
    changes: { description: same },
  });
  await plane.update_task({
    project: "P",
    task: "W1",
    changes: { description: "Set it up, then ship" },
  });
  expect(patched).toEqual([
    { name: "Ship CI" },
    { description_html: "<p>Set it up, then ship</p>" },
  ]);
});

test("past Plane's rate limit, a list goes on as its window resets", async () => {
  const projects = Array.from({ length: 250 }, (_, n) => ({
    id: `P${n}`,
    name: `Web ${n}`,
    identifier: `W${n}`,
  }));
  let asked = 0;
  const call = async (url: string) =>
    // The second request is one too many for this minute.
    ++asked === 2
      ? new Response(null, {
          status: 429,
          headers: {
            "x-ratelimit-reset": String(Math.floor(Date.now() / 1000)),
          },
        })
      : paged(projects, url);
  const plane = operations(
    () => ({ base_url: "https://plane.example.com", workspace: "acme" }),
    () => "k",
    call,
  );
  const found = await plane.projects();
  expect(found.projects.map((project) => project.id)).toEqual(
    projects.map((project) => project.id),
  );
  expect(asked).toBe(4);
});
