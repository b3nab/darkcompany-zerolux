import { afterEach, expect, test } from "bun:test";
import { act } from "react";
import { testWindow } from "./test-window";

testWindow();
const query = "(prefers-reduced-motion: reduce)";
const media = matchMedia(query);
const original = matchMedia;
let still = false;
Object.defineProperty(media, "matches", { get: () => still });
globalThis.matchMedia = (value) => (value === query ? media : original(value));
const { createRoot } = await import("react-dom/client");
const { MotionSettings } = await import("./motion");
const { TurnLine } = await import("./TurnLine");
const { default: SwipeRow } = await import("./bits/SwipeRow");
let root: ReturnType<typeof createRoot>;
afterEach(async () => {
  await act(async () => root?.unmount());
  document.body.replaceChildren();
  still = false;
});

test("turn links follow motion changes while the same session stays open", async () => {
  const view = document.createElement("div");
  view.appendChild(document.createElement("div")).dataset.at = "1";
  const scrolls: (ScrollBehavior | undefined)[] = [];
  view.scrollTo = (options?: ScrollToOptions | number) => {
    if (typeof options === "object") scrolls.push(options.behavior);
  };
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root.render(
      <MotionSettings>
        <TurnLine
          blocks={[
            {
              key: "1",
              at: 1,
              kind: "input",
              time: null,
              text: "First",
              chat: null,
            },
          ]}
          scroller={{ current: view }}
          leave={() => {}}
          working={false}
          asks={false}
        />
      </MotionSettings>,
    ),
  );
  const link = document.querySelector("nav button") as HTMLButtonElement;
  for (const reduce of [false, true, false]) {
    await act(async () => {
      still = reduce;
      media.dispatchEvent(new Event("change"));
    });
    await act(async () => link.click());
  }
  expect(scrolls).toEqual(["smooth", "auto", "smooth"]);
});

test("a reduced-motion dismissal commits once without waiting for the swipe or collapse", async () => {
  still = true;
  let selected = 0;
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root.render(
      <MotionSettings>
        <SwipeRow
          open
          actions={[
            { id: "archive", label: "Archive", onSelect: () => selected++ },
          ]}
        />
      </MotionSettings>,
    ),
  );
  await act(async () => {
    document
      .querySelector("button:not([aria-controls])")!
      .dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
  });
  expect(selected).toBe(1);
});
