import { afterEach, expect, test } from "bun:test";
import { act } from "react";
import { testWindow } from "./test-window";

const browser = testWindow();
const { createRoot } = await import("react-dom/client");
const { SidePanel } = await import("./components/side-panel");
let root: ReturnType<typeof createRoot> | undefined;
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
});

test("two pages of a kind side by side, one with a panel and one without, keep each their own", async () => {
  // Every box has a width, which the panels share.
  const width = Object.getOwnPropertyDescriptor(
    browser.HTMLElement.prototype,
    "offsetWidth",
  );
  Object.defineProperty(browser.HTMLElement.prototype, "offsetWidth", {
    configurable: true,
    get: () => 700,
  });
  const page = (key: string, panel: boolean) => (
    <SidePanel
      key={key}
      id="fixture"
      wide
      panel={panel && <p data-panel-of={key} />}
      size={300}
      min={200}
      max={500}
    >
      <p data-page={key} />
    </SidePanel>
  );
  root = createRoot(document.body.appendChild(document.createElement("div")));
  const draw = (...pages: [string, boolean][]) =>
    act(async () =>
      root!.render(<>{pages.map(([key, panel]) => page(key, panel))}</>),
    );
  const shown = (what: string) =>
    [...document.querySelectorAll<HTMLElement>(`[${what}]`)].map((one) =>
      one.getAttribute(what),
    );
  try {
    await draw(["a", true]);
    await draw(["a", true], ["b", false]);
    expect(shown("data-page")).toEqual(["a", "b"]);
    await draw(["a", false], ["b", true]);
    await draw(["b", true], ["a", true]);
    await draw(["a", false]);
    expect(shown("data-page")).toEqual(["a"]);
    expect(shown("data-panel-of")).toEqual([]);
  } finally {
    if (width)
      Object.defineProperty(
        browser.HTMLElement.prototype,
        "offsetWidth",
        width,
      );
  }
});
