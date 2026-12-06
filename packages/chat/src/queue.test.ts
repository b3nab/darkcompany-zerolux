import { afterEach, expect, test } from "bun:test";
import { setKernelFetch } from "./client";
import {
  clearQueue,
  editQueued,
  noteQueued,
  queueRead,
  readQueue,
  removeQueued,
  reorderQueue,
  sendQueued,
} from "./queue";

afterEach(() => setKernelFetch());

const base = "http://192.0.2.10:4310/w/ws-a";

/** A kernel that notes each call, and answers a queue read with what it holds. */
function kernel() {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  setKernelFetch(async (url, init) => {
    const method = init?.method ?? "GET";
    calls.push({
      method,
      path: url.slice(`${base}/api`.length),
      ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}),
    });
    return Response.json(method === "GET" ? { queue: [] } : {});
  });
  return calls;
}

test("each change to a queue reaches its item, then the queue is read again as it now is", async () => {
  const calls = kernel();
  await editQueued(base, "s/1", "q 1", "Run the tests first");
  await removeQueued(base, "s/1", "q 1");
  await sendQueued(base, "s/1", "q 2");
  await reorderQueue(base, "s/1", ["q 3", "q 2"]);
  await clearQueue(base, "s/1");
  const read = { method: "GET", path: "/sessions/s%2F1/queue" };
  expect(calls).toEqual([
    {
      method: "PATCH",
      path: "/sessions/s%2F1/queue/q%201",
      body: { text: "Run the tests first" },
    },
    read,
    { method: "DELETE", path: "/sessions/s%2F1/queue/q%201" },
    read,
    { method: "POST", path: "/sessions/s%2F1/queue/q%202/send", body: {} },
    read,
    {
      method: "PUT",
      path: "/sessions/s%2F1/queue/order",
      body: { ids: ["q 3", "q 2"] },
    },
    read,
    { method: "DELETE", path: "/sessions/s%2F1/queue" },
    read,
  ]);
});

test("a change the kernel refuses fails, and the queue is not read for it", async () => {
  const calls: string[] = [];
  setKernelFetch(async (url, init) => {
    calls.push(init?.method ?? "GET");
    return Response.json({ error: "Not found" }, { status: 404 });
  });
  await expect(removeQueued(base, "s", "gone")).rejects.toThrow();
  expect(calls).toEqual(["DELETE"]);
});

test("a queue is read with what waits and what is being handed over, and an input just queued shows before it is read again", async () => {
  const item = (id: string) => ({
    id,
    text: id,
    images: [],
    created_at: 0,
    author_id: "me",
  });
  const at = "http://192.0.2.11:4310/w/ws-b";
  let held: object = { queue: [item("q1")], handing: ["q0"] };
  setKernelFetch(async () => Response.json(held));
  await readQueue(at, "s1");
  expect(queueRead(at, "s1")).toEqual({
    waiting: [item("q1")],
    handing: ["q0"],
  });
  // Queued a moment ago: there at once, once, before the queue is read again.
  noteQueued(at, "s1", item("q2"));
  noteQueued(at, "s1", item("q2"));
  expect(queueRead(at, "s1")).toEqual({
    waiting: [item("q1"), item("q2")],
    handing: ["q0"],
  });
  // A kernel that does not say what it hands over hands nothing over.
  held = { queue: [] };
  await readQueue(at, "s1");
  expect(queueRead(at, "s1")).toEqual({ waiting: [], handing: [] });
  // A session whose queue was never read has none to show yet.
  expect(queueRead(at, "s2")).toBeUndefined();
  noteQueued(at, "s2", item("q3"));
  expect(queueRead(at, "s2")).toEqual({ waiting: [item("q3")], handing: [] });
});
