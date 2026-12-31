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
          turns={[
            { at: 1, words: "First", from: null, to: null, failed: false },
          ]}
          backTo={async () => {}}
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

test("a turn not read yet is read back to, then shown, and the arrows go through the turns", async () => {
  still = true;
  const view = document.createElement("div");
  const drawn = (at: number) =>
    (view.appendChild(document.createElement("div")).dataset.at = String(at));
  drawn(20);
  const steps: string[] = [];
  view.scrollTo = () => void steps.push("shown");
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root.render(
      <MotionSettings>
        <TurnLine
          turns={[10, 20].map((at) => ({
            at,
            words: String(at),
            from: null,
            to: null,
            failed: false,
          }))}
          backTo={async (at) => {
            steps.push(`read ${at}`);
            drawn(at);
          }}
          scroller={{ current: view }}
          leave={() => {}}
          working={false}
          asks={false}
        />
      </MotionSettings>,
    ),
  );
  const [first, last] = [
    ...document.querySelectorAll<HTMLButtonElement>("nav button"),
  ];
  expect([first!.tabIndex, last!.tabIndex]).toEqual([-1, 0]);
  await act(async () => {
    last!.focus();
    last!.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }),
    );
  });
  expect(document.activeElement).toBe(first!);
  await act(async () => {
    first!.click();
    await new Promise((done) => setTimeout(done, 40));
  });
  expect(steps).toEqual(["read 10", "shown"]);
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
