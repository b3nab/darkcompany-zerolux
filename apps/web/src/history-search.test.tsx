import { afterEach, expect, test } from "bun:test";
import { act } from "react";
import type { Chat } from "@zerolux/chat";
import { testWindow } from "./test-window";

testWindow();
const { createRoot } = await import("react-dom/client");
const { setKernelFetch, useHistorySearch } = await import("@zerolux/chat");
const { MemoryRouter, useLocation } = await import("react-router");
const { Search } = await import("./Search");
let root: ReturnType<typeof createRoot> | undefined;

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  setKernelFetch();
  document.body.replaceChildren();
});

const KERNEL = "http://192.0.2.10:4310/w/search";

/** The hook, mounted with what is typed: what it gives now, and what the kernel was asked. */
async function typed(
  query: string,
  answer: (asked: string) => unknown = () => ({
    results: [],
    truncated: false,
  }),
) {
  const asked: string[] = [];
  setKernelFetch(async (url) => {
    asked.push(url.slice(`${KERNEL}/api`.length));
    return Response.json(answer(asked.at(-1)!));
  });
  const seen: { now?: ReturnType<typeof useHistorySearch> } = {};
  function Probe() {
    seen.now = useHistorySearch(query, KERNEL);
    return null;
  }
  root = createRoot(document.createElement("div"));
  await act(async () => root!.render(<Probe />));
  // Past the pause that follows the typing.
  await act(async () => Bun.sleep(350));
  return { asked, now: () => seen.now! };
}

test("one character is searched, as a word of one ideogram is", async () => {
  const { asked, now } = await typed("木");
  expect(asked).toEqual([
    `/sessions/search?q=${encodeURIComponent("木")}&limit=50`,
  ]);
  expect(now().results).toEqual([]);
  expect(now().searching).toBe(false);
});

test("nothing typed is not searched", async () => {
  const { asked, now } = await typed("  ");
  expect(asked).toEqual([]);
  expect(now().searching).toBe(false);
});

const hit = (at: number) => ({
  session_id: "s",
  title: "Session",
  harness: "pi",
  at,
  time: null,
  kind: "text",
  snippet: `release ${at}`,
});

test("all that matches is read, a page at a time from where the last one ended", async () => {
  const { asked, now } = await typed("release", (url) =>
    url.includes("cursor=")
      ? { results: [hit(2)], next: null, truncated: false }
      : { results: [hit(1)], next: "after one", truncated: false },
  );
  expect(now().results?.map((found) => found.at)).toEqual([1]);
  await act(async () => now().more?.());
  await act(async () => Bun.sleep(10));
  expect(asked.at(-1)).toBe(
    `/sessions/search?q=release&limit=50&cursor=${encodeURIComponent("after one")}`,
  );
  expect(now().results?.map((found) => found.at)).toEqual([1, 2]);
  // The last page: nothing more to read.
  expect(now().more).toBeUndefined();
});

async function palette(query: string, sessions: unknown[] = []) {
  let at = "";
  function Where() {
    const location = useLocation();
    at = location.pathname + location.search;
    return null;
  }
  const chat = {
    known: true,
    sessions,
    conversations: [
      { id: "c-ended", kind: "meeting", title: "Budget", members: [] },
    ],
  } as unknown as Chat;
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root!.render(
      <MemoryRouter>
        <Where />
        <Search
          open
          setOpen={() => {}}
          chat={chat}
          actors={[]}
          natives={[]}
          places={[]}
        />
      </MemoryRouter>,
    ),
  );
  const input = document.querySelector<HTMLInputElement>("[cmdk-input]")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(input, query);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return () => at;
}

test("the palette opens a meeting conversation found by its kind", async () => {
  setKernelFetch(async () => Response.json({ results: [] }));
  const at = await palette("meetings");
  await act(async () =>
    document
      .querySelector<HTMLElement>('[cmdk-item][data-value$=" c-ended"]')!
      .click(),
  );
  expect(at()).toBe("/chats/c-ended");
});

test("the palette finds a session by its harness's name and by its latest words", async () => {
  setKernelFetch(async () => Response.json({ results: [] }));
  const session = (id: string, harness: string, summary: string) => ({
    id,
    harness,
    title: `Task ${id}`,
    summary,
    workspace: "/home/owner/app",
    actor_id: null,
    archived_at: null,
    created_at: 1,
    output_at: 2,
  });
  const sessions = [
    session("s-aspen", "pi", "The invoices are sorted by month"),
    session("s-birch", "codex", "Nothing yet"),
  ];
  const found = () =>
    [...document.querySelectorAll<HTMLElement>("[cmdk-item]")]
      .map((item) => item.dataset.value?.split(" ").at(-1))
      .filter((id) => id?.startsWith("s-"));
  await palette("codex", sessions);
  expect(found()).toEqual(["s-birch"]);
  await act(async () => root?.unmount());
  document.body.replaceChildren();
  await palette("invoices sorted", sessions);
  expect(found()).toEqual(["s-aspen"]);
});

test("the palette leads to what waits for one", async () => {
  setKernelFetch(async () => Response.json({ results: [] }));
  const at = await palette("for you");
  const item = [...document.querySelectorAll<HTMLElement>("[cmdk-item]")].find(
    (one) => one.dataset.value?.startsWith("For you"),
  );
  expect(item).toBeDefined();
  await act(async () => item!.click());
  expect(at()).toBe("/approvals");
});

test("the palette keeps partial results through a failed page and opens a match on retry", async () => {
  let pages = 0;
  setKernelFetch(async (url) => {
    if (!url.includes("cursor="))
      return Response.json({
        results: Array.from({ length: 13 }, (_, i) => hit(i)),
        next: "next",
        truncated: true,
      });
    if (++pages === 1)
      return Response.json({ error: "fixture-51" }, { status: 503 });
    return Response.json({ results: [hit(80)], truncated: false });
  });
  const at = await palette("release");
  await act(async () => Bun.sleep(350));
  const rows = () => [
    ...document.querySelectorAll<HTMLElement>("[cmdk-item] mark"),
  ];
  const more = () =>
    document.querySelector<HTMLElement>(
      '[cmdk-item][data-value="more-history"]',
    );
  expect(rows()).toHaveLength(13);
  expect(document.querySelector("[cmdk-list] [role=status]")).not.toBeNull();
  const input = document.querySelector<HTMLInputElement>("[cmdk-input]")!;
  for (const key of ["End", "Enter"]) {
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    });
  }
  expect(document.querySelector("[cmdk-list] [role=alert]")).not.toBeNull();
  expect(rows()).toHaveLength(13);
  await act(async () => more()!.click());
  expect(document.querySelector("[cmdk-list] [role=alert]")).toBeNull();
  expect(document.querySelector("[cmdk-list] [role=status]")).not.toBeNull();
  expect(rows()).toHaveLength(14);
  expect(more()).toBeNull();
  await act(async () => rows().at(-1)!.click());
  expect(at()).toBe("/console/s?at=80");
});

test("a failed history search does not appear empty", async () => {
  setKernelFetch(async () =>
    Response.json({ error: "fixture-52" }, { status: 500 }),
  );
  await palette("zzxxyyqq");
  await act(async () => Bun.sleep(350));
  expect(document.querySelector("[cmdk-list] [role=alert]")).not.toBeNull();
  expect(document.querySelector("[cmdk-empty]")).toBeNull();
});
