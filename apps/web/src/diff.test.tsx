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
  Node: browser.Node,
  Element: browser.Element,
  HTMLElement: browser.HTMLElement,
  HTMLTextAreaElement: browser.HTMLTextAreaElement,
  HTMLButtonElement: browser.HTMLButtonElement,
  HTMLIFrameElement: browser.HTMLIFrameElement,
  Event: browser.Event,
  MouseEvent: browser.MouseEvent,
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
const { setKernelFetch } = await import("@zerolux/chat");
const { UiSpace } = await import("@zerolux/ui/host");
const { uiComponents } = await import("./native-ui");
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

const piece: UiPiece = {
  extension: "aspen.git",
  space: "session",
  name: "changes",
  title: "Changes",
  view: { kind: "native", entry: "ui/changes.js" },
};
const patch = [
  "diff --git a/src/app.ts b/src/app.ts",
  "index 1111111..2222222 100644",
  "--- a/src/app.ts",
  "+++ b/src/app.ts",
  "@@ -1,3 +1,4 @@",
  " const aspen = 1;",
  "-const birch = 2;",
  "+const birch = 3;",
  "+const cedar = 4;",
  " export { aspen };",
].join("\n");

/** The kit's Diff as the web gives it to a view beside a session. */
async function show(over: string, onNote?: (text: string) => Promise<void>) {
  setKernelFetch(async () => Response.json({ actions: [] }));
  const Diff = uiComponents.Diff;
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root!.render(
      <UiSpace
        piece={piece}
        context={{ session_id: "session" }}
        kernel="https://fixture.example.test"
        save={async () => {}}
        open={async () => {}}
        copy={async () => {}}
        chooseChat={async () => null}
        go={() => {}}
        actors={[]}
      >
        <Diff patch={over} path="src/app.ts" onNote={onNote} />
      </UiSpace>,
    ),
  );
}
const numbers = () => [
  ...document.querySelectorAll<HTMLButtonElement>("[role=row] button"),
];

test("a diff numbers its lines as they are before and after, and a binary file has none", async () => {
  await show(patch);
  expect(numbers().map((line) => line.textContent)).toEqual([
    "11",
    "2",
    "2",
    "3",
    "34",
  ]);
  // Without a way to send a note, the lines are only read.
  expect(numbers().every((line) => line.disabled)).toBe(true);
  await act(async () => root!.unmount());

  await show(
    "diff --git a/logo.png b/logo.png\nBinary files a/logo.png and b/logo.png differ",
  );
  expect(document.querySelector("[role=table]")).toBeNull();
});

test("a note on lines is given as the file, the lines and the words, and stays with what went wrong until it is sent", async () => {
  const given: string[] = [];
  let fail = true;
  await show(patch, async (text) => {
    given.push(text);
    if (fail) throw new Error("fixture refusal");
  });
  // The added lines: the second of the file, then with Shift through the third.
  await act(async () => numbers()[2]!.click());
  await act(async () =>
    numbers()[3]!.dispatchEvent(
      new MouseEvent("click", { bubbles: true, shiftKey: true }),
    ),
  );
  const box = () => document.querySelector("textarea");
  const send = async () => {
    await act(async () =>
      document.querySelector<HTMLButtonElement>("button[type=submit]")!.click(),
    );
    await act(async () => {});
  };
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value",
    )!.set!.call(box(), " Keep birch at two ");
    box()!.dispatchEvent(new Event("input", { bubbles: true }));
  });

  await send();
  expect(given).toEqual(["src/app.ts:2-3: Keep birch at two"]);
  expect(box()!.value).toBe(" Keep birch at two ");
  expect(document.querySelector("[role=alert]")!.textContent).toContain(
    "fixture refusal",
  );

  fail = false;
  await send();
  expect(given).toHaveLength(2);
  expect(box()).toBeNull();
});
