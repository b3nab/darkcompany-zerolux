import { afterAll, expect, test } from "bun:test";
import { act } from "react";
import { Window } from "happy-dom";

// A browser whose microphone only counts how often it is opened; no kernel is reached.
const page = new Window({ url: "https://fixture.example.test" });
const globals = {
  window: page,
  document: page.document,
  navigator: page.navigator,
  HTMLElement: page.HTMLElement,
  HTMLButtonElement: page.HTMLButtonElement,
  Element: page.Element,
  Node: page.Node,
  MutationObserver: page.MutationObserver,
  getComputedStyle: page.getComputedStyle.bind(page),
  IS_REACT_ACT_ENVIRONMENT: true,
  MediaRecorder: class {},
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

test("an empty box does not record: its filled button waits for words, and only Dictate opens the microphone", async () => {
  let opened = 0;
  let sends = 0;
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: {
      getUserMedia: async () => {
        opened++;
        throw new DOMException("", "NotAllowedError");
      },
    },
  });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  try {
    // The workspace transcribes: the microphone is there to dictate.
    await act(async () =>
      root.render(
        <Composer
          label="Fixture"
          placeholder=""
          text=""
          setText={() => {}}
          open
          busy={false}
          send={() => {
            sends++;
          }}
          voice={{ transcription: true }}
        />,
      ),
    );
    // The filled button ends the row; a keyboard press on it starts nothing.
    const filled = [...container.querySelectorAll("button")].at(-1)!;
    await act(async () => filled.click());
    expect(opened).toBe(0);
    expect(sends).toBe(0);
    expect(filled.disabled).toBe(true);
    // Dictate, the microphone in the row, still records.
    await act(async () =>
      container
        .querySelector<HTMLButtonElement>("button[aria-pressed]")!
        .click(),
    );
    expect(opened).toBe(1);
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
