import { expect, test } from "bun:test";
import { API, operations, status, statusFor } from "./tracker.ts";

const STATUSES = [
  { status: "backlog", type: "open" },
  { status: "to do", type: "custom" },
  { status: "in progress", type: "custom" },
  { status: "review", type: "custom" },
  { status: "complete", type: "closed" },
];

test("ClickUp's statuses and Projects' states map both ways", () => {
  expect(status({ status: "review", type: "custom" })).toBe("in_review");
  expect(status({ status: "complete", type: "closed" })).toBe("done");
  expect(status({ status: "Open", type: "open" })).toBe("todo");
  expect(statusFor(STATUSES, "in_review")).toBe("review");
  expect(statusFor(STATUSES, "done")).toBe("complete");
});

const TASK = {
  id: "t1",
  custom_id: "WEB-3",
  name: "CI",
  text_content: "Set it up",
  status: { status: "review", type: "custom" },
  priority: { priority: "high" },
  due_date: String(Date.parse("2026-11-01T00:00:00Z")),
  url: "https://app.clickup.com/t/t1",
  tags: [{ name: "ci" }, { name: "old" }],
  assignees: [{ username: "ben" }],
  date_updated: "1792000000000",
};

test("an account's lists and tasks are read live, created, changed, commented on and deleted there", async () => {
  const sent: { path: string; method: string; body?: any }[] = [];
  const call = async (url: string, init: RequestInit = {}) => {
    expect(new Headers(init.headers).get("authorization")).toBe("pk_1");
    const method = init.method ?? "GET";
    const path = url.slice(API.length);
    sent.push({
      path,
      method,
      body: init.body ? JSON.parse(String(init.body)) : undefined,
    });
    if (path === "/user")
      return Response.json({ user: { email: "ben@example.com" } });
    if (path === "/team") return Response.json({ teams: [{ id: "T" }] });
    if (path === "/team/T/space")
      return Response.json({ spaces: [{ id: "S", name: "Web" }] });
    if (path === "/space/S/list")
      return Response.json({ lists: [{ id: "L", name: "Sprint" }] });
    if (path === "/space/S/folder") return Response.json({ folders: [] });
    if (path.startsWith("/list/L/task?"))
      return Response.json({ tasks: [TASK], last_page: true });
    if (path === "/list/L") return Response.json({ statuses: STATUSES });
    if (path === "/list/L/task")
      return Response.json({ ...TASK, id: "t2", custom_id: null });
    if (path === "/task/t1/comment" && method === "GET")
      return Response.json({
        comments: [
          {
            id: "c1",
            comment_text: "Looks good",
            date: "1792000000000",
            user: { username: "ana" },
          },
        ],
      });
    if (path === "/task/t1/comment")
      return Response.json({ id: 9, date: 1792000000001 });
    if (path.startsWith("/task/t1/tag/")) return Response.json({});
    if (path === "/task/t1") return Response.json(TASK);
    if (path === "/task/gone") return new Response(null, { status: 404 });
    throw new Error(`unexpected ${method} ${path}`);
  };
  const clickup = operations(() => "pk_1", call);
  expect(await clickup.check()).toEqual({ account: "ben@example.com" });
  expect((await clickup.projects()).projects).toEqual([
    { id: "L", name: "Web / Sprint" },
  ]);
  const [task] = (await clickup.tasks({ project: "L" })).tasks;
  expect(task).toMatchObject({
    id: "t1",
    key: "WEB-3",
    status: "in_review",
    priority: "high",
    due: "2026-11-01",
    labels: ["ci", "old"],
    people: ["ben"],
  });
  expect((await clickup.task({ task: "t1" })).comments).toEqual([
    expect.objectContaining({ author: "ana", text: "Looks good" }),
  ]);
  const created = await clickup.create_task({
    project: "L",
    task: { title: "Docs", status: "done", labels: ["docs"] },
  });
  expect(created.key).toBe("#t2");
  expect(
    sent.find((call) => call.path === "/list/L/task" && call.method === "POST")!
      .body,
  ).toEqual({
    name: "Docs",
    status: "complete",
    tags: ["docs"],
  });
  await clickup.update_task({
    project: "L",
    task: "t1",
    changes: { labels: ["ci", "new"], priority: "low" },
  });
  expect(
    sent
      .filter((call) => call.path.startsWith("/task/t1/tag/"))
      .map((call) => `${call.method} ${call.path}`),
  ).toEqual(["DELETE /task/t1/tag/old", "POST /task/t1/tag/new"]);
  expect(sent.find((call) => call.method === "PUT")!.body).toEqual({
    priority: 4,
  });
  await clickup.comment({ task: "t1", text: "Shipped" });
  await clickup.delete_task({ task: "t1" });
  await expect(clickup.task({ task: "gone" })).rejects.toThrow();
});

/** A list's tasks as ClickUp pages them, 100 a page; `last` says whether a page is the last. */
const pages =
  (count: number, last: boolean) =>
  async (url: string): Promise<Response> => {
    const page = Number(new URL(url).searchParams.get("page"));
    const tasks = Array.from({ length: count }, (_, n) => ({
      ...TASK,
      id: `t${n}`,
      custom_id: null,
    })).slice(page * 100, (page + 1) * 100);
    return Response.json(
      last ? { tasks, last_page: (page + 1) * 100 >= count } : { tasks },
    );
  };

test("a list's tasks are read to its last page", async () => {
  const clickup = operations(() => "pk_1", pages(2050, true));
  expect((await clickup.tasks({ project: "L" })).tasks).toHaveLength(2050);
});

test("a list's tasks are read to its last page when ClickUp does not say which it is", async () => {
  const clickup = operations(() => "pk_1", pages(2050, false));
  expect((await clickup.tasks({ project: "L" })).tasks).toHaveLength(2050);
});

test("every comment of a task is read, the oldest first", async () => {
  // Newest first, 25 a page; older ones go on from the last one's date and id, given together.
  const comments = Array.from({ length: 60 }, (_, n) => ({
    id: `c${n}`,
    comment_text: `Note ${n}`,
    date: String(1792000000000 + n),
    user: { username: "ana" },
  })).reverse();
  const call = async (url: string) => {
    const { pathname, searchParams } = new URL(url);
    if (pathname === "/api/v2/task/t1") return Response.json(TASK);
    if (pathname !== "/api/v2/task/t1/comment")
      throw new Error(`unexpected ${url}`);
    const start = searchParams.get("start");
    const id = searchParams.get("start_id");
    const after = comments.findIndex(
      (comment) => comment.id === id && comment.date === start,
    );
    if (start === null && id === null)
      return Response.json({ comments: comments.slice(0, 25) });
    if (after < 0) return new Response(null, { status: 400 });
    return Response.json({ comments: comments.slice(after + 1, after + 26) });
  };
  const clickup = operations(() => "pk_1", call);
  const read = await clickup.task({ task: "t1" });
  expect(read.comments).toHaveLength(comments.length);
  expect(read.comments.map((comment) => comment.id)).toEqual(
    Array.from({ length: 60 }, (_, n) => `c${n}`),
  );
});

test("a description is written only when its text changed, so what ClickUp keeps beside the text stays", async () => {
  const put: Record<string, unknown>[] = [];
  const found = {
    ...TASK,
    description: "Set it up",
    text_content: "Set it up\n",
  };
  const call = async (url: string, init: RequestInit = {}) => {
    const path = url.slice(API.length);
    if (path === "/task/t1/comment") return Response.json({ comments: [] });
    if (path === "/task/t1" && init.method === "PUT") {
      const body = JSON.parse(String(init.body));
      put.push(body);
      return Response.json({ ...found, ...body });
    }
    if (path === "/task/t1") return Response.json(found);
    throw new Error(`unexpected ${init.method ?? "GET"} ${path}`);
  };
  const clickup = operations(() => "pk_1", call);
  // The text an agent read, sent back as Projects passes it on: without the spaces around it.
  const same = (await clickup.task({ task: "t1" })).description.trim();
  await clickup.update_task({
    project: "L",
    task: "t1",
    changes: { title: "Ship CI", description: same },
  });
  await clickup.update_task({
    project: "L",
    task: "t1",
    changes: { description: same },
  });
  await clickup.update_task({
    project: "L",
    task: "t1",
    changes: { description: "Set it up, then ship" },
  });
  expect(put).toEqual([
    { name: "Ship CI" },
    { description: "Set it up, then ship" },
  ]);
});

test("past ClickUp's rate limit, a list's tasks go on as it resets", async () => {
  const all = pages(2050, true);
  let asked = 0;
  const call = async (url: string) =>
    // The third request is one too many for this minute.
    ++asked === 3
      ? new Response(null, {
          status: 429,
          headers: {
            "x-ratelimit-reset": String(Math.floor(Date.now() / 1000)),
          },
        })
      : all(url);
  const clickup = operations(() => "pk_1", call);
  const { tasks } = await clickup.tasks({ project: "L" });
  expect(tasks.map((task) => task.id)).toEqual(
    Array.from({ length: 2050 }, (_, n) => `t${n}`),
  );
  expect(asked).toBe(22);
});
