import { afterAll, afterEach, expect, test } from "bun:test";
import { act } from "react";
import { Window } from "happy-dom";
import type { UiPiece } from "@zerolux/chat";

// `bun run test` uses --parallel: every file has its own globals and module registry.
const browser = new Window({ url: "https://fixture.example.test" });
const globals = {
  window: browser,
  document: browser.document,
  navigator: browser.navigator,
  IS_REACT_ACT_ENVIRONMENT: true,
};
const previous = Object.keys(globals).map(
  (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const,
);
for (const [key, value] of Object.entries(globals))
  Object.defineProperty(globalThis, key, {
    configurable: true,
    writable: true,
    value,
  });

const { createRoot } = await import("react-dom/client");
const { setKernelFetch, uiNotice, usePieceCounts } =
  await import("@zerolux/chat");
let root: ReturnType<typeof createRoot> | undefined;

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  setKernelFetch();
});
afterAll(async () => {
  await browser.happyDOM.abort();
  for (const [key, descriptor] of previous)
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
});

const piece = (name: string, badge?: string): UiPiece => ({
  extension: "aspen.board",
  space: "session",
  name,
  title: name,
  view: { kind: "native", entry: `ui/native/${name}.js` },
  ...(badge ? { badge } : {}),
});
const pieces = [
  piece("cards", "count"),
  piece("notes"),
  piece("broken", "fails"),
];

test("a piece's count is read where it shows, again when the session has worked or its extension says so, and only for pieces that count", async () => {
  const base = "http://192.0.2.10:4310/w/counts";
  const asked: { path: string; body: unknown }[] = [];
  let count = 3;
  setKernelFetch(async (url, init) => {
    const path = url.slice(`${base}/api`.length);
    if (path === "/actions")
      return Response.json({
        actions: [
          {
            extension: "aspen.board",
            name: "count",
            // It asks for the session: the place the pieces show in goes with the call.
            input: {
              type: "object",
              properties: { session_id: { type: "string" } },
            },
          },
          {
            extension: "aspen.board",
            name: "fails",
            input: { type: "object" },
          },
        ],
      });
    asked.push({ path, body: JSON.parse(String(init?.body)) });
    return path.endsWith("/fails")
      ? Response.json({ error: "refused" }, { status: 500 })
      : Response.json({ result: { count } });
  });
  const seen: { now?: Record<string, number> } = {};
  function Probe({ revision }: { revision: number }) {
    seen.now = usePieceCounts(pieces, { session_id: "s1" }, revision, base);
    return null;
  }
  root = createRoot(document.createElement("div"));
  await act(async () => root!.render(<Probe revision={1} />));
  await act(async () => Bun.sleep(0));
  expect(seen.now).toEqual({ "aspen.board/cards": 3 });
  expect(asked).toEqual([
    { path: "/ext/aspen.board/count", body: { session_id: "s1" } },
    { path: "/ext/aspen.board/fails", body: {} },
  ]);

  count = 5;
  await act(async () => root!.render(<Probe revision={2} />));
  await act(async () => Bun.sleep(0));
  expect(seen.now).toEqual({ "aspen.board/cards": 5 });

  // What the panel itself did changes no revision: its extension's event asks again.
  count = 0;
  await act(async () =>
    uiNotice({ type: "extension.event", event: "aspen.board/changed" }),
  );
  await act(async () => Bun.sleep(0));
  expect(seen.now).toEqual({ "aspen.board/cards": 0 });

  // Another extension's event asks nothing.
  const calls = asked.length;
  await act(async () =>
    uiNotice({ type: "extension.event", event: "birch.notes/changed" }),
  );
  await act(async () => Bun.sleep(0));
  expect(asked.length).toBe(calls);
});
