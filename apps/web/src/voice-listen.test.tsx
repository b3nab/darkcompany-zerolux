import { afterAll, afterEach, expect, test } from "bun:test";
import { act } from "react";
import { Window } from "happy-dom";
import type { Chat } from "@zerolux/chat";

// A browser whose speech is a fake: nothing is heard, no kernel is reached.
const browser = new Window({ url: "https://fixture.example.test" });
const spoken: string[] = [];
let cancelled = 0;
let local = true;
let ended: (() => void) | undefined;
class Utterance {
  voice?: unknown;
  lang = "";
  onend?: () => void;
  onerror?: (event: { error: string }) => void;
  constructor(public text: string) {}
}
const synth = {
  getVoices: () => (local ? [{ lang: "en-US", localService: true }] : []),
  addEventListener() {},
  removeEventListener() {},
  speak(phrase: Utterance) {
    spoken.push(phrase.text);
    ended = () => phrase.onend?.();
  },
  cancel() {
    cancelled++;
  },
};
const globals = {
  window: browser,
  document: browser.document,
  navigator: browser.navigator,
  HTMLElement: browser.HTMLElement,
  Element: browser.Element,
  Node: browser.Node,
  getComputedStyle: browser.getComputedStyle.bind(browser),
  localStorage: browser.localStorage,
  speechSynthesis: synth,
  SpeechSynthesisUtterance: Utterance,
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
const { MemoryRouter } = await import("react-router");
const { setKernelFetch } = await import("@zerolux/chat");
const { VoiceLineProvider, useListen } = await import("./voice-line");
const { Listen, VOICE_SETTINGS } = await import("./components/listen");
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

function Text() {
  const listen = useListen("session:aspen");
  return listen ? <Listen {...listen("4", "The tests pass.", null)} /> : null;
}

async function render() {
  // No extension answers: no agent or standard voice, only this device's.
  setKernelFetch(async () => Response.json({ error: "none" }, { status: 404 }));
  const container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () =>
    root!.render(
      <MemoryRouter>
        <VoiceLineProvider
          chat={{ sessions: [], approvals: [], outputs: {} } as unknown as Chat}
          workspace="w"
          person="aspen-owner"
        >
          <Text />
        </VoiceLineProvider>
      </MemoryRouter>,
    ),
  );
  const button = () =>
    container.querySelector<HTMLButtonElement>("button[aria-pressed]")!;
  const click = () => act(async () => button().click());
  return { container, button, click };
}

test("Listen reads an agent's text with the device's voice when the agent has none, and stops it", async () => {
  local = true;
  spoken.length = 0;
  const { button, click } = await render();
  expect(button().getAttribute("aria-pressed")).toBe("false");
  await click();
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  expect(spoken).toEqual(["The tests pass."]);
  expect(button().getAttribute("aria-pressed")).toBe("true");
  const before = cancelled;
  await click();
  expect(cancelled).toBeGreaterThan(before);
  expect(button().getAttribute("aria-pressed")).toBe("false");
  // Heard to its end, it is no longer reading.
  await click();
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  await act(async () => ended?.());
  expect(button().getAttribute("aria-pressed")).toBe("false");
});

test("with no voice anywhere, Listen leads to the voice settings", async () => {
  local = false;
  const { container, click } = await render();
  await click();
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  const alert = container.querySelector('[role="alert"]');
  expect(alert?.querySelector("a")?.getAttribute("href")).toBe(VOICE_SETTINGS);
});
