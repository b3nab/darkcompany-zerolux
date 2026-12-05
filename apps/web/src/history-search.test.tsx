import { afterAll, afterEach, expect, test } from "bun:test";
import { act } from "react";
import { Window } from "happy-dom";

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
const { setKernelFetch, useHistorySearch } = await import("@zerolux/chat");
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

const KERNEL = "http://192.0.2.10:4310/w/search";

/** The hook, mounted with what is typed: what it gives now, and what the kernel was asked. */
async function typed(query: string) {
  const asked: string[] = [];
  setKernelFetch(async (url) => {
    asked.push(url.slice(`${KERNEL}/api`.length));
    return Response.json({ results: [], truncated: false });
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
