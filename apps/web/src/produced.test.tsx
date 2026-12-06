import { afterAll, afterEach, expect, test } from "bun:test";
import { act } from "react";
import { Window } from "happy-dom";
import type { Produced, ProducedFile, StoredPlace } from "@zerolux/chat";

// `bun run test` uses --parallel: every file has its own globals and module registry.
const browser = new Window({ url: "https://fixture.example.test" });
const globals = {
  window: browser,
  document: browser.document,
  navigator: browser.navigator,
  Node: browser.Node,
  Element: browser.Element,
  HTMLElement: browser.HTMLElement,
  HTMLButtonElement: browser.HTMLButtonElement,
  HTMLIFrameElement: browser.HTMLIFrameElement,
  MutationObserver: browser.MutationObserver,
  getComputedStyle: browser.getComputedStyle.bind(browser),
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
const { setKernelFetch, STORAGE } = await import("@zerolux/chat");
const { MemoryRouter } = await import("react-router");
const { ProducedPanel } = await import("./Produced");
let root: ReturnType<typeof createRoot> | undefined;

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
});
afterAll(async () => {
  setKernelFetch();
  await browser.happyDOM.abort();
  for (const [key, descriptor] of previous)
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
});

const file = (
  path: string,
  change: ProducedFile["change"],
  at: number | null = Date.now(),
): ProducedFile => ({
  path,
  change,
  at,
  session_id: "session",
  folder: "/tmp/aspen",
});

/** A panel on what a kernel answers: what its session produced, and where Storage holds it. */
async function panel(
  produced: Produced,
  stored?: StoredPlace[],
  /** Storage brings its page of files. */
  page = false,
) {
  const asked: string[] = [];
  const opened: string[] = [];
  setKernelFetch(async (url) => {
    const path = new URL(url, "https://fixture.example.test").pathname;
    asked.push(path);
    if (path.endsWith("/produced")) return Response.json(produced);
    if (path.endsWith("/extensions"))
      return Response.json({
        extensions: stored
          ? [
              {
                id: STORAGE,
                enabled: true,
                running: true,
                contributes: {
                  ui: page
                    ? [
                        {
                          space: "page",
                          name: "files",
                          title: "Files",
                          view: { kind: "native" },
                        },
                      ]
                    : [],
                },
              },
            ]
          : [],
      });
    if (path.endsWith(`/ext/${STORAGE}/where`))
      return Response.json({ result: { found: stored } });
    return Response.json({}, { status: 404 });
  });
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root!.render(
      <MemoryRouter>
        <ProducedPanel
          session="session"
          revision={0}
          open={(_, path) => opened.push(path)}
          close={() => {}}
        />
      </MemoryRouter>,
    ),
  );
  // What Storage holds is asked once the files are known.
  await act(async () => {});
  await act(async () => {});
  return { asked, opened };
}
const rows = () =>
  [...document.querySelectorAll("li")].map((row) => ({
    text: row.textContent,
    opens: row.querySelector("button[type=button]:not([aria-label])") !== null,
  }));

test("a file in its session's folder opens by its path from there; one deleted, or outside the folder, does not", async () => {
  const { opened, asked } = await panel({
    complete: true,
    files: [
      file("/tmp/aspen/src/app.ts", "modified"),
      file("/tmp/aspen/old.txt", "deleted"),
      file("/tmp/birch/outside.txt", "written"),
    ],
  });
  expect(rows().map((row) => row.opens)).toEqual([true, false, false]);
  // Without Storage nothing is asked of it, and every file is under its day.
  expect(asked.some((path) => path.endsWith("/where"))).toBe(false);
  expect(document.querySelectorAll("section")).toHaveLength(2);
  // Outside its folder a file is named by its whole path.
  expect(rows()[2]!.text).toContain("/tmp/birch");
  await act(async () =>
    document
      .querySelector<HTMLButtonElement>("li button[type=button]")!
      .click(),
  );
  expect(opened).toEqual(["src/app.ts"]);
});

test("what Storage holds is listed apart, once, by its place there", async () => {
  const files = [
    file("/tmp/aspen/src/app.ts", "modified"),
    file("/tmp/aspen/out/report.md", "added"),
  ];
  const held = await panel({ complete: true, files }, [
    {
      file: "/tmp/aspen/out/report.md",
      location: "place",
      name: "cedar",
      path: "reports/report.md",
    },
  ]);
  expect(held.asked.some((path) => path.endsWith("/where"))).toBe(true);
  expect(rows()).toHaveLength(2);
  // Under its day the one Storage does not hold; then the other, where Storage has it.
  expect(document.querySelectorAll("section")).toHaveLength(3);
  expect(rows()[1]!.text).toContain("cedar/reports");
});

test("what Storage holds opens its page of files on it, where the workspace has that page", async () => {
  const produced = {
    complete: true,
    files: [file("/tmp/aspen/out/report.md", "added")],
  };
  const held = [
    {
      file: "/tmp/aspen/out/report.md",
      location: "place",
      name: "cedar",
      path: "reports/q3 report.md",
    },
  ];
  const link = () => document.querySelector("li a")?.getAttribute("href");
  await panel(produced, held, true);
  // The page is told where and which, as its address carries them.
  const to = new URL(link()!, "https://fixture.example.test");
  expect(to.pathname).toBe(`/x/${STORAGE}/files`);
  expect(Object.fromEntries(to.searchParams)).toEqual({
    location: "place",
    path: "reports/q3 report.md",
  });
  await act(async () => root!.unmount());
  document.body.replaceChildren();

  // Without the page there is nowhere to go: the file is only listed.
  await panel(produced, held);
  expect(link()).toBeUndefined();
});
