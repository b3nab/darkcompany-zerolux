import { afterAll, expect, test } from "bun:test";
import { act } from "react";
import { Window } from "happy-dom";

// A composer whose page changes width. Nothing lays the page out here: the box's sizes are given.
const page = new Window({ url: "https://fixture.example.test" });
let resized: (() => void) | undefined;
const globals = {
  window: page,
  document: page.document,
  navigator: page.navigator,
  HTMLElement: page.HTMLElement,
  HTMLButtonElement: page.HTMLButtonElement,
  HTMLIFrameElement: page.HTMLIFrameElement,
  Element: page.Element,
  Node: page.Node,
  MutationObserver: page.MutationObserver,
  getComputedStyle: page.getComputedStyle.bind(page),
  IS_REACT_ACT_ENVIRONMENT: true,
  ResizeObserver: class {
    constructor(private readonly changed: () => void) {}
    observe() {
      resized = this.changed;
    }
    disconnect() {
      resized = undefined;
    }
  },
};
const originals = Object.keys(globals).map(
  (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const,
);
for (const [key, value] of Object.entries(globals))
  Object.defineProperty(globalThis, key, {
    configurable: true,
    writable: true,
    value,
  });
const { createRoot } = await import("react-dom/client");
const { Composer } = await import("./components/composer");
afterAll(async () => {
  await page.happyDOM.abort();
  for (const [key, desc] of originals)
    if (desc) Object.defineProperty(globalThis, key, desc);
    else Reflect.deleteProperty(globalThis, key);
});

test("the composer's box takes its text's height again when its width changes, as its page moves beside another", async () => {
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  try {
    await act(async () =>
      root.render(
        <Composer
          label="Fixture"
          placeholder=""
          text="A draft"
          setText={() => {}}
          open
          busy={false}
          send={() => {}}
          voice={{ transcription: false, send: async () => {} }}
        />,
      ),
    );
    const box = container.querySelector("textarea")!;
    const size = { width: 320, height: 192 };
    Object.defineProperty(box, "clientWidth", { get: () => size.width });
    Object.defineProperty(box, "scrollHeight", { get: () => size.height });
    // Narrow, its lines wrap: it is as tall as they are.
    resized!();
    expect(box.style.height).toBe("192px");
    // Its own height changing is no reason to measure it again.
    size.height = 44;
    resized!();
    expect(box.style.height).toBe("192px");
    // Wide again, its text is on one line.
    size.width = 640;
    resized!();
    expect(box.style.height).toBe("44px");
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
