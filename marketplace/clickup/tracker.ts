/**
 * Projects' tracker for ClickUp, over its REST API: each source is what a ClickUp account
 * reaches, its projects the lists of its spaces and folders and their tasks the lists' tasks,
 * live. What each operation does, with any `fetch`.
 */

export const API = "https://api.clickup.com/api/v2";

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/**
 * Waits until a time in epoch milliseconds, a second at least: a clock ahead of the service's
 * does not ask again at once.
 */
const pause = (at: number) =>
  new Promise((resolve) =>
    setTimeout(resolve, Math.max((at || 0) - Date.now(), 1000)),
  );

type Status = { status: string; type: string; orderindex?: number };

/** ClickUp's priorities: 1 urgent, 2 high, 3 normal, 4 low. */
const PRIORITY: Record<string, number> = {
  urgent: 1,
  high: 2,
  medium: 3,
  low: 4,
};
const NAMED: Record<string, string> = {
  urgent: "urgent",
  high: "high",
  normal: "medium",
  low: "low",
};

/** A list's status as a Projects state: by its type, and its name for the ones it names. */
export function status(found: { status: string; type: string }) {
  const name = found.status.toLowerCase();
  if (found.type === "closed" || found.type === "done") return "done";
  if (/cancel/.test(name)) return "cancelled";
  if (/review/.test(name)) return "in_review";
  if (/backlog/.test(name)) return "backlog";
  if (found.type === "open") return "todo";
  return "in_progress";
}

/** The list's status for a Projects state, if it has one that maps to it. */
export function statusFor(statuses: Status[], wanted: string) {
  return statuses.find((found) => status(found) === wanted)?.status;
}

interface Task {
  id: string;
  custom_id?: string | null;
  name: string;
  description?: string | null;
  text_content?: string | null;
  status: { status: string; type: string };
  priority: { priority: string } | null;
  due_date: string | null;
  url: string;
  tags?: { name: string }[];
  assignees?: { username?: string; email?: string }[];
  date_created?: string;
  date_updated?: string;
}

/** The text ClickUp shows for a task's description. */
const described = (found: Task) =>
  found.text_content ?? found.description ?? "";

const task = (found: Task) => ({
  id: found.id,
  key: found.custom_id || `#${found.id}`,
  title: found.name,
  description: described(found),
  status: status(found.status),
  priority: found.priority
    ? (NAMED[found.priority.priority] ?? "none")
    : "none",
  labels: (found.tags ?? []).map((tag) => tag.name),
  due: found.due_date
    ? new Date(Number(found.due_date)).toISOString().slice(0, 10)
    : null,
  people: (found.assignees ?? []).map(
    (person) => person.username || person.email || "",
  ),
  url: found.url,
  created_at: found.date_created ? Number(found.date_created) : null,
  updated_at: found.date_updated ? Number(found.date_updated) : null,
});

export function operations(token: () => string, call: Fetch = fetch) {
  const ask = async <T>(path: string, init: RequestInit = {}) => {
    if (!token()) throw new Error("Give ClickUp's API token");
    const send = () =>
      call(`${API}${path}`, {
        ...init,
        headers: { authorization: token(), "content-type": "application/json" },
      });
    let response = await send();
    // Past ClickUp's rate limit for a token (100 requests a minute on most plans), asked again as
    // it resets: `X-RateLimit-Reset`, "in Unix timestamp format"
    // (https://developer.clickup.com/docs/rate-limits), which does not say seconds or milliseconds.
    while (
      response.status === 429 &&
      response.headers.has("x-ratelimit-reset")
    ) {
      const reset = Number(response.headers.get("x-ratelimit-reset"));
      await pause(reset > 1e12 ? reset : reset * 1000);
      response = await send();
    }
    if (!response.ok)
      throw new Error(
        `ClickUp refused (${response.status === 404 ? "not found" : response.status})`,
      );
    return (await response.json()) as T;
  };
  /**
   * A Projects task's fields as ClickUp's. A description is written only when it is not the
   * text `current` shows: written again, that text would take the place of the formatting,
   * links and images ClickUp keeps beside it.
   */
  const fields = async (
    list: string,
    given: Record<string, unknown>,
    current?: Task,
  ) => {
    const sent: Record<string, unknown> = {};
    if (typeof given.title === "string") sent.name = given.title;
    if (
      typeof given.description === "string" &&
      (!current || given.description.trim() !== described(current).trim())
    )
      sent.description = given.description;
    if (typeof given.priority === "string")
      sent.priority = PRIORITY[given.priority] ?? null;
    if ("due" in given)
      sent.due_date =
        typeof given.due === "string"
          ? Date.parse(`${given.due}T00:00:00Z`)
          : null;
    if (typeof given.status === "string") {
      const { statuses } = await ask<{ statuses: Status[] }>(`/list/${list}`);
      const found = statusFor(statuses, given.status);
      if (found) sent.status = found;
    }
    if (Array.isArray(given.labels)) sent.tags = given.labels;
    return sent;
  };
  return {
    check: async () => {
      const { user } = await ask<{
        user: { email?: string; username?: string };
      }>(`/user`);
      return { account: user.email ?? user.username ?? null };
    },
    projects: async () => {
      const lists: { id: string; name: string }[] = [];
      const { teams } = await ask<{ teams: { id: string }[] }>(`/team`);
      for (const team of teams) {
        const { spaces } = await ask<{
          spaces: { id: string; name: string }[];
        }>(`/team/${team.id}/space`);
        for (const space of spaces) {
          const { lists: loose } = await ask<{
            lists: { id: string; name: string }[];
          }>(`/space/${space.id}/list`);
          const { folders } = await ask<{
            folders: { name: string; lists: { id: string; name: string }[] }[];
          }>(`/space/${space.id}/folder`);
          for (const list of loose)
            lists.push({ id: list.id, name: `${space.name} / ${list.name}` });
          for (const folder of folders)
            for (const list of folder.lists)
              lists.push({
                id: list.id,
                name: `${space.name} / ${folder.name} / ${list.name}`,
              });
        }
      }
      return { projects: lists };
    },
    tasks: async (args: { project: string }) => {
      const found: Task[] = [];
      // "Responses are limited to 100 tasks per page."
      // (https://developer.clickup.com/reference/gettasks): pages follow until the last one.
      for (let page = 0; ; page++) {
        const { tasks, last_page } = await ask<{
          tasks: Task[];
          last_page?: boolean;
        }>(
          `/list/${args.project}/task?include_closed=true&subtasks=true&page=${page}`,
        );
        found.push(...tasks);
        // Without `last_page`, a page short of those 100 is the last.
        if (!tasks.length || (last_page ?? tasks.length < 100)) break;
      }
      return { tasks: found.map(task) };
    },
    task: async (args: { task: string }) => {
      const found = await ask<Task>(`/task/${args.task}`);
      const comments: {
        id: string;
        comment_text: string;
        date: string;
        user?: { username?: string };
      }[] = [];
      // "By default, the request returns the 25 most recent comments", newest first, and "To
      // fetch the next page of history (older comments), you must use the `start` and
      // `start_id` parameters together" (https://developer.clickup.com/reference/gettaskcomments),
      // those of the last comment read: so a page short of 25 is the last.
      for (let from = ""; ;) {
        const page = (
          await ask<{ comments: typeof comments }>(
            `/task/${args.task}/comment${from}`,
          )
        ).comments;
        comments.push(...page);
        const last = page.at(-1);
        if (!last || page.length < 25) break;
        from = `?${new URLSearchParams({ start: last.date, start_id: last.id })}`;
      }
      return {
        ...task(found),
        comments: comments
          .map((comment) => ({
            id: comment.id,
            by: null,
            author: comment.user?.username ?? null,
            text: comment.comment_text,
            at: Number(comment.date),
          }))
          .sort((a, b) => a.at - b.at),
      };
    },
    create_task: async (args: {
      project: string;
      task: Record<string, unknown>;
    }) =>
      task(
        await ask<Task>(`/list/${args.project}/task`, {
          method: "POST",
          body: JSON.stringify(await fields(args.project, args.task)),
        }),
      ),
    update_task: async (args: {
      project: string;
      task: string;
      changes: Record<string, unknown>;
    }) => {
      // As it is now: its tags, and the text it shows for its description.
      const current =
        Array.isArray(args.changes.labels) ||
        typeof args.changes.description === "string"
          ? await ask<Task>(`/task/${args.task}`)
          : undefined;
      const { tags, ...rest } = await fields(
        args.project,
        args.changes,
        current,
      );
      // A task's tags change one by one.
      if (Array.isArray(tags)) {
        const had = current?.tags?.map((tag) => tag.name) ?? [];
        for (const name of had.filter(
          (name) => !(tags as string[]).includes(name),
        ))
          await ask(`/task/${args.task}/tag/${encodeURIComponent(name)}`, {
            method: "DELETE",
          });
        for (const name of (tags as string[]).filter(
          (name) => !had.includes(name),
        ))
          await ask(`/task/${args.task}/tag/${encodeURIComponent(name)}`, {
            method: "POST",
          });
      }
      // Nothing left to change is not sent, and the task is read as it is.
      return task(
        Object.keys(rest).length
          ? await ask<Task>(`/task/${args.task}`, {
              method: "PUT",
              body: JSON.stringify(rest),
            })
          : await ask<Task>(`/task/${args.task}`),
      );
    },
    comment: async (args: { task: string; text: string }) => {
      const made = await ask<{ id: string | number; date: number }>(
        `/task/${args.task}/comment`,
        {
          method: "POST",
          body: JSON.stringify({ comment_text: args.text }),
        },
      );
      return {
        id: String(made.id),
        by: null,
        author: null,
        text: args.text,
        at: Number(made.date),
      };
    },
    delete_task: async (args: { task: string }) => {
      await ask(`/task/${args.task}`, { method: "DELETE" });
      return {};
    },
  };
}
