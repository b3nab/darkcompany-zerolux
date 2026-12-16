import { afterAll, expect, test } from "bun:test";
import { act } from "react";
import { Window } from "happy-dom";

// `bun run test` uses --parallel: every file has its own globals and module registry.
const browser = new Window({ url: "https://fixture.example.test" });
const globals = {
  window: browser,
  document: browser.document,
  navigator: browser.navigator,
  matchMedia: browser.matchMedia.bind(browser),
  IS_REACT_ACT_ENVIRONMENT: true,
};
const previous = new Map(
  Object.keys(globals).map((key) => [
    key,
    Object.getOwnPropertyDescriptor(globalThis, key),
  ]),
);
for (const [key, value] of Object.entries(globals))
  Object.defineProperty(globalThis, key, {
    configurable: true,
    writable: true,
    value,
  });

const { createRoot } = await import("react-dom/client");
const { MessageText } = await import("@/components/message-text");
const { SessionFilesProvider } = await import("@/components/local-files");

afterAll(() => {
  for (const [key, descriptor] of previous)
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else delete (globalThis as Record<string, unknown>)[key];
});

test("a file an agent names by its path in the project opens in the viewer, on the line it points at", async () => {
  const opened: [string, number | undefined][] = [];
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <SessionFilesProvider
        files={{
          id: "aspen",
          folder: "/work/aspen",
          images: [],
          here: false,
          openFile: (path: string, line?: number) => opened.push([path, line]),
        }}
      >
        <MessageText
          text={
            "- [apps/web/src/App.tsx](apps/web/src/App.tsx#L36)\n- [src/lib/jobs.ts](src/lib/jobs.ts)"
          }
        />
      </SessionFilesProvider>,
    ),
  );
  // Its words stay its words: the link is not stopped, nor turned into a note of its own.
  expect(container.textContent).not.toContain("blocked");
  const chips = [...container.querySelectorAll("button")];
  expect(chips).toHaveLength(2);
  await act(async () => void chips[0]!.click());
  await act(async () => void chips[1]!.click());
  expect(opened).toEqual([
    ["apps/web/src/App.tsx", 36],
    ["src/lib/jobs.ts", undefined],
  ]);
  await act(async () => root.unmount());
  container.remove();
});
