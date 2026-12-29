import { afterAll, afterEach, expect, test } from "bun:test";
import { act } from "react";
import { Window } from "happy-dom";
import type { Toast } from "@zerolux/ui";

// The Git extension's view, drawn with this app's kit, against a kernel that answers as the
// extension's contract says: what reaches the extension when the person acts.

// `bun run test` uses --parallel: every file has its own globals and module registry.
const browser = new Window({ url: "https://fixture.example.test" });
const globals = {
  window: browser,
  document: browser.document,
  navigator: browser.navigator,
  localStorage: browser.localStorage,
  Node: browser.Node,
  Element: browser.Element,
  HTMLElement: browser.HTMLElement,
  HTMLInputElement: browser.HTMLInputElement,
  HTMLTextAreaElement: browser.HTMLTextAreaElement,
  Event: browser.Event,
  KeyboardEvent: browser.KeyboardEvent,
  MouseEvent: browser.MouseEvent,
  MutationObserver: browser.MutationObserver,
  ResizeObserver: browser.ResizeObserver,
  getComputedStyle: browser.getComputedStyle.bind(browser),
  matchMedia: browser.matchMedia.bind(browser),
  requestAnimationFrame: browser.requestAnimationFrame.bind(browser),
  cancelAnimationFrame: browser.cancelAnimationFrame.bind(browser),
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
const { UiSpace, listenToasts, moduleHost, uiModule } =
  await import("@zerolux/ui/host");
const { PlaceTitle, uiComponents } = await import("./native-ui");
// The view built as the kernel builds it, and run as the app runs it: with the app's own
// React and `@zerolux/ui`.
const React = await import("react");
const runtime = await import("react/jsx-runtime");
const built = await Bun.build({
  // A path of this system's, not the address's: on Windows the two differ.
  entrypoints: [
    Bun.fileURLToPath(
      new URL("../../../marketplace/git/ui/src/changes.tsx", import.meta.url),
    ),
  ],
  format: "cjs",
  target: "browser",
  minify: true,
  define: { "process.env.NODE_ENV": '"production"' },
  external: ["react", "react/jsx-runtime", "@zerolux/ui"],
});
if (!built.success)
  throw new AggregateError(built.logs, "The view did not build");
const host = moduleHost(
  {
    react: React,
    "react/jsx-runtime": runtime,
    "@zerolux/ui": uiModule(uiComponents),
  },
  () => "changes",
);
(0, eval)(
  `globalThis.__zeroluxModule("ui/native/changes.js", function (module, exports, require) {\n${await built.outputs[0]!.text()}\n});`,
);
const Changes = host.view("changes")!;

let root: ReturnType<typeof createRoot> | undefined;
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
  setKernelFetch();
});
afterAll(async () => {
  await browser.happyDOM.abort();
  for (const [key, descriptor] of previous)
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
});

const kernel = "http://192.0.2.7:4310";

const change = (path: string, staged: string, unstaged: string) => ({
  path,
  from: null,
  staged,
  unstaged,
  added: 3,
  removed: 1,
  binary: false,
  conflict: false,
});

const status = (more: Record<string, unknown> = {}) => ({
  repo: true,
  unborn: false,
  remote: true,
  operation: null,
  branch: "cedar/export",
  head: "9f3c2a1aa",
  upstream: "origin/cedar/export",
  ahead: 0,
  behind: 0,
  changes: [],
  discarded: [],
  ...more,
});

const staged = [
  "diff --git a/src/a.ts b/src/a.ts",
  "@@ -10,2 +10,2 @@ total",
  "-old",
  "+new",
].join("\n");
const unstaged = [
  "diff --git a/src/a.ts b/src/a.ts",
  "@@ -1,1 +1,2 @@",
  " top",
  "+added",
].join("\n");

const commit = (subject: string, pushed = true) => ({
  oid: subject,
  short: subject,
  subject,
  message: `${subject}\n\nWith totals.`,
  author: "cedar",
  at: 1,
  pushed,
  merge: false,
});

/**
 * A kernel for the extension: it answers its reads and notes what it was asked to do. Its
 * history is `all`, of which the branch's own commits are `own`, all pushed unless said.
 */
function extension(
  state: Record<string, unknown>,
  history: { all: string[]; own: string[]; pushed?: boolean } = {
    all: [],
    own: [],
  },
) {
  const asked: { action: string; input: Record<string, unknown> }[] = [];
  // What is discarded is kept until it is had back, as the extension keeps it.
  const kept = (state.discarded ?? []) as { id: string }[];
  const reads = new Set([
    "status",
    "diff",
    "history",
    "pull_request",
    "branches",
    "commit_files",
  ]);
  setKernelFetch(async (url, init) => {
    const path = new URL(String(url)).pathname;
    if (path.endsWith("/actions")) return Response.json({ actions: [] });
    const action = path.split("/").at(-1)!;
    const input = init?.body ? JSON.parse(String(init.body)) : {};
    if (!reads.has(action)) asked.push({ action, input });
    if (action === "discard")
      kept.push({ id: `d${asked.length}`, paths: input.paths, at: 1 } as never);
    if (action === "undo_discard")
      kept.splice(
        kept.findIndex((one) => one.id === input.id),
        1,
      );
    const result =
      action === "status"
        ? state
        : action === "diff"
          ? { diff: input.staged ? staged : unstaged }
          : action === "history"
            ? {
                commits: (input.own ? history.own : history.all).map((one) =>
                  commit(one, history.pushed ?? true),
                ),
                more: false,
                ...(input.own ? { base: "main" } : {}),
              }
            : action === "pull_request"
              ? { pull_request: null, gh: "ok" }
              : action === "discard"
                ? { discarded: kept.at(-1) }
                : {};
    return Response.json({ result });
  });
  return asked;
}

/** The piece's name, as its extension's manifest gives it: what its panel's tab says. */
const TITLE = "Git";

async function draw(write?: (text: string) => Promise<void>, compact = false) {
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root!.render(
      <UiSpace
        piece={{
          extension: "zerolux.git",
          space: "session",
          name: "changes",
          title: TITLE,
          view: { kind: "native", entry: "ui/native/changes.js" },
        }}
        context={{ session_id: "s1" }}
        kernel={kernel}
        save={async () => {}}
        open={async () => {}}
        copy={async () => {}}
        chooseChat={async () => null}
        actors={[]}
        write={write}
        compact={compact}
        go={() => {}}
      >
        {/* In a session's panel, under the tab that already says its name. */}
        <PlaceTitle.Provider value={TITLE}>
          <Changes />
        </PlaceTitle.Provider>
      </UiSpace>,
    ),
  );
  // The reads answer.
  for (let i = 0; i < 5; i++) await act(async () => {});
}

const press = (element: Element) =>
  act(async () => {
    element.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
const boxes = () => [...document.querySelectorAll('[role="checkbox"]')];
/** The view's foot: what is held under its list. */
const foot = () => document.querySelector("nav")!.lastElementChild!;
async function type(field: HTMLTextAreaElement, text: string) {
  const set = Object.getOwnPropertyDescriptor(
    browser.HTMLTextAreaElement.prototype,
    "value",
  )!.set!;
  await act(async () => {
    set.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const writer = async () => {};

test("a file's box puts it in the next commit or takes it out, and the box over all does every file", async () => {
  const asked = extension(
    status({
      changes: [change("src/a.ts", "M", "M"), change("notes.md", ".", "?")],
    }),
  );
  await draw(writer);
  const [all, a, notes] = boxes();
  expect(all!.getAttribute("aria-checked")).toBe("mixed");
  expect(a!.getAttribute("aria-checked")).toBe("mixed");
  expect(notes!.getAttribute("aria-checked")).toBe("false");
  await press(notes!);
  await press(all!);
  expect(asked).toEqual([
    { action: "stage", input: { paths: ["notes.md"] } },
    { action: "stage", input: { paths: ["src/a.ts", "notes.md"] } },
  ]);
});

test("with nothing in the commit the foot commits all of it, with the message kept until it is used", async () => {
  const asked = extension(status({ changes: [change("src/b.ts", ".", "M")] }));
  await draw(writer);
  const message = foot().querySelector("textarea") as HTMLTextAreaElement;
  await type(message, "Export invoices");
  // Closed and opened again, the message is still there.
  await act(async () => root!.unmount());
  await draw(writer);
  const again = foot().querySelector("textarea") as HTMLTextAreaElement;
  expect(again.value).toBe("Export invoices");
  await press(foot().querySelector("button")!);
  for (let i = 0; i < 3; i++) await act(async () => {});
  expect(asked).toEqual([
    { action: "commit", input: { message: "Export invoices", all: true } },
  ]);
  expect((foot().querySelector("textarea") as HTMLTextAreaElement).value).toBe(
    "",
  );
});

test("a part of a file is staged or unstaged where it is, by its place on its side and its header", async () => {
  const asked = extension(status({ changes: [change("src/a.ts", "M", "M")] }));
  await draw(writer);
  // Where there is room, the first file shows beside the list.
  const parts = [
    ...document.querySelectorAll('[role="table"] .sticky button'),
  ].filter((button) => !button.hasAttribute("aria-haspopup"));
  expect(parts.length).toBe(2);
  await press(parts[0]!);
  await press(parts[1]!);
  expect(asked).toEqual([
    {
      action: "stage_hunk",
      input: { path: "src/a.ts", hunk: 0, header: "@@ -1,1 +1,2 @@" },
    },
    {
      action: "unstage_hunk",
      input: { path: "src/a.ts", hunk: 0, header: "@@ -10,2 +10,2 @@ total" },
    },
  ]);
});

test("the view is named as its piece: it leaves the name to its tab, and the way back says it", async () => {
  extension(status({ changes: [change("src/b.ts", ".", "M")] }));
  await draw(writer);
  const list = document.querySelector("nav")!;
  expect(list.getAttribute("aria-label")).toBe(TITLE);
  expect(list.querySelector("h2")).toBeNull();
  expect(document.querySelector("[data-split-back]")!.textContent).toBe(TITLE);
});

test("the commit's box says what it is for once, in itself", async () => {
  extension(status({ changes: [change("src/b.ts", ".", "M")] }));
  await draw(writer);
  expect(foot().querySelectorAll("label").length).toBe(0);
  expect(
    foot().querySelector("textarea")!.getAttribute("placeholder"),
  ).toBeTruthy();
});

test("with no changes the foot pushes what is not pushed", async () => {
  const asked = extension(status({ ahead: 2 }));
  await draw(writer);
  await press(foot().querySelector("button")!);
  for (let i = 0; i < 3; i++) await act(async () => {});
  expect(asked).toEqual([{ action: "push", input: {} }]);
});

test("someone who only follows the session has nothing to tick or press", async () => {
  extension(status({ changes: [change("src/a.ts", ".", "M")], ahead: 1 }));
  await draw(undefined);
  expect(boxes()).toEqual([]);
  expect(document.querySelectorAll("nav textarea").length).toBe(0);
  expect(
    document.querySelectorAll('[role="table"] .sticky button').length,
  ).toBe(0);
});

test("discarding asks nothing, and its Undo stays in the view until it is used, let go, or a commit is made", async () => {
  const asked = extension(status({ changes: [change("src/c.ts", ".", "M")] }));
  const toasts: Toast[] = [];
  const stop = listenToasts((toast) => toasts.push(toast));
  await draw(writer);
  const buttons = () => [...document.querySelectorAll("nav button")];
  const plain = buttons().length;
  /** Discards the file from its menu: the buttons it brings to the view. */
  const discard = async () => {
    const before = buttons();
    await press(document.querySelector('li [aria-haspopup="menu"]')!);
    // Its last line discards.
    await press([...document.querySelectorAll('[role="menuitem"]')].at(-1)!);
    for (let i = 0; i < 3; i++) await act(async () => {});
    return buttons().filter((one) => !before.includes(one));
  };
  let [undo, close] = await discard();
  expect(asked).toEqual([
    { action: "discard", input: { paths: ["src/c.ts"] } },
  ]);
  // Nothing over the view: the way back is in it, and stays there, opened again too.
  expect(toasts).toEqual([]);
  expect(close).toBeDefined();
  // Where they stand among the view's buttons.
  const at = buttons().indexOf(undo!);
  await act(async () => root!.unmount());
  await draw(writer);
  expect(buttons().length).toBe(plain + 2);
  [undo] = buttons().slice(at, at + 1);
  await press(undo!);
  for (let i = 0; i < 3; i++) await act(async () => {});
  expect(asked.at(-1)).toEqual({ action: "undo_discard", input: { id: "d1" } });
  expect(buttons().length).toBe(plain);
  // Let go: nothing is asked.
  [, close] = await discard();
  await press(close!);
  expect(asked.at(-1)!.action).toBe("discard");
  expect(buttons().length).toBe(plain);
  // A commit lets it go too.
  await discard();
  await type(
    foot().querySelector("textarea") as HTMLTextAreaElement,
    "Export invoices",
  );
  await press(foot().querySelector("button")!);
  for (let i = 0; i < 3; i++) await act(async () => {});
  expect(asked.at(-1)!.action).toBe("commit");
  expect(buttons().length).toBe(plain);
  stop();
});

test("a merge with conflicts left cannot go on; once none are left it can", async () => {
  const conflict = { ...change("src/d.ts", "U", "U"), conflict: true };
  const asked = extension(status({ operation: "merge", changes: [conflict] }));
  await draw(writer);
  expect(foot().querySelector("button")!.hasAttribute("disabled")).toBe(true);
  await act(async () => root!.unmount());
  const later = extension(status({ operation: "merge", changes: [] }));
  await draw(writer);
  await press(foot().querySelector("button")!);
  for (let i = 0; i < 3; i++) await act(async () => {});
  expect(asked).toEqual([]);
  expect(later).toEqual([{ action: "continue", input: {} }]);
});

test("the session's agent is asked to commit with the person's words", async () => {
  extension(status({ changes: [change("src/e.ts", ".", "M")] }));
  const written: string[] = [];
  await draw(async (text) => void written.push(text));
  const arrow = foot().querySelector('[aria-haspopup="menu"]')!;
  await act(async () => {
    arrow.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  // Its last line asks the agent.
  await press([...document.querySelectorAll('[role="menuitem"]')].at(-1)!);
  for (let i = 0; i < 3; i++) await act(async () => {});
  expect(written.length).toBe(1);
});

test("a pull request is drafted from the branch's own commits, not from all its history, into their base", async () => {
  const asked = extension(status(), {
    all: ["Remove legacy CSV", "Export invoices", "Round totals", "First"],
    own: ["Remove legacy CSV", "Export invoices"],
  });
  await draw(writer);
  await press(foot().querySelector("button")!);
  for (let i = 0; i < 5; i++) await act(async () => {});
  const form = document.querySelector('[role="dialog"]')!;
  expect((form.querySelector("input") as HTMLInputElement).value).toBe(
    "Export invoices",
  );
  // Its first button opens it.
  await press(form.querySelector("button")!);
  for (let i = 0; i < 3; i++) await act(async () => {});
  expect(asked).toEqual([
    {
      action: "open_pull_request",
      input: {
        title: "Export invoices",
        body: "- Export invoices\n- Remove legacy CSV",
        draft: false,
        base: "main",
      },
    },
  ]);
});

test("with nothing to commit, the last commit's message alone is edited, and kept until it is saved", async () => {
  const asked = extension(status({ ahead: 1 }), {
    all: ["Export invoices"],
    own: [],
    pushed: false,
  });
  await draw(writer);
  await press(foot().querySelector('[aria-haspopup="menu"]')!);
  // Its last line edits the last commit's message.
  await press([...document.querySelectorAll('[role="menuitem"]')].at(-1)!);
  const box = foot().querySelector("textarea") as HTMLTextAreaElement;
  expect(box.value).toBe("Export invoices\n\nWith totals.");
  await type(box, "Export invoices as CSV");
  // Closed and opened again, the words are still there.
  await act(async () => root!.unmount());
  await draw(writer);
  const again = foot().querySelector("textarea") as HTMLTextAreaElement;
  expect(again.value).toBe("Export invoices as CSV");
  await press(foot().querySelector("button")!);
  for (let i = 0; i < 3; i++) await act(async () => {});
  expect(asked).toEqual([
    {
      action: "commit",
      input: { message: "Export invoices as CSV", amend: true, only: true },
    },
  ]);
  expect(foot()?.querySelector("textarea") ?? null).toBeNull();
});

test("opening a file in a narrow panel mounts only the sheet's diff", async () => {
  extension(status({ changes: [change("src/a.ts", "M", "M")] }));
  await draw(writer, true);
  expect(document.querySelectorAll('[role="table"]')).toHaveLength(0);
  await press(document.querySelector("nav li [data-row]")!);
  for (let i = 0; i < 3; i++) await act(async () => {});
  const sheets = document.querySelectorAll('[role="dialog"]');
  expect(sheets).toHaveLength(1);
  const patches = document.querySelectorAll('[role="table"]');
  expect(patches.length).toBeGreaterThan(0);
  expect([...patches].every((table) => sheets[0]!.contains(table))).toBe(true);
});
