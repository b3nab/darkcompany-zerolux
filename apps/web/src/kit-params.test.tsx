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
const { setKernelFetch } = await import("@zerolux/chat");
const { UiSpace } = await import("@zerolux/ui/host");
const { useGo, useParams } = await import("@zerolux/ui");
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

const piece: UiPiece = {
  extension: "aspen.files",
  space: "page",
  name: "files",
  title: "Files",
  view: { kind: "native", entry: "ui/native/files.js" },
};

test("a page reads what it was opened with, the same while it is the same, and goes to another page with more", async () => {
  setKernelFetch(async () => Response.json({ actions: [] }));
  const went: unknown[][] = [];
  const seen: Record<string, string>[] = [];
  let go: ReturnType<typeof useGo> | undefined;
  function Probe() {
    seen.push(useParams());
    go = useGo();
    return null;
  }
  const place = (params?: Record<string, string>) => (
    <UiSpace
      piece={piece}
      context={{}}
      kernel="http://192.0.2.10:4310/w/params"
      save={async () => {}}
      open={async () => {}}
      copy={async () => {}}
      chooseChat={async () => null}
      actors={[]}
      params={params}
      go={(...to) => void went.push(to)}
    >
      <Probe />
    </UiSpace>
  );
  root = createRoot(document.createElement("div"));
  // Opened with nothing, as outside a page: empty, never missing.
  await act(async () => root!.render(place()));
  expect(seen.at(-1)).toEqual({});

  await act(async () => root!.render(place({ path: "notes/plan.md" })));
  const opened = seen.at(-1);
  expect(opened).toEqual({ path: "notes/plan.md" });
  // The same words in a new object give the view the same params: nothing to read again.
  await act(async () => root!.render(place({ path: "notes/plan.md" })));
  expect(seen.at(-1)).toBe(opened!);

  go!("aspen.files", "files", { path: "src" });
  expect(went).toEqual([["aspen.files", "files", { path: "src" }]]);
});
