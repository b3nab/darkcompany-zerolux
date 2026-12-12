import { afterAll, afterEach, expect, test } from "bun:test";
import { act } from "react";
import { Window } from "happy-dom";
import type { Chat } from "@zerolux/chat";

// A browser whose audio is a fake: nothing is heard, the kernel is a fake too.
const browser = new Window({ url: "https://fixture.example.test" });
const played: string[] = [];
let paused = 0;
let ended: (() => void) | undefined;
class Audio {
  onended?: () => void;
  onerror?: () => void;
  constructor(public src: string) {}
  play() {
    played.push(this.src);
    ended = () => this.onended?.();
    return Promise.resolve();
  }
  pause() {
    paused++;
  }
}
const globals = {
  window: browser,
  document: browser.document,
  navigator: browser.navigator,
  HTMLElement: browser.HTMLElement,
  Element: browser.Element,
  Node: browser.Node,
  getComputedStyle: browser.getComputedStyle.bind(browser),
  localStorage: browser.localStorage,
  Audio,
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

/** What Voice was asked to say, and in which language. */
const asked: { action: string; text: string; language?: string }[] = [];

async function render(defaults: Record<string, boolean>) {
  // Voice with its standard voice where `defaults` says so; no agent has a voice of its own.
  asked.length = 0;
  setKernelFetch(async (url, init) => {
    const path = String(url).split("?")[0]!;
    if (path.endsWith("/actions"))
      return Response.json({
        actions: ["voices", "speak", "speak_default"].map((name) => ({
          extension: "zerolux.voice",
          name,
        })),
      });
    if (path.endsWith("/zerolux.voice/voices"))
      return Response.json({ result: { voices: [], defaults } });
    const action = path.split("/").pop()!;
    if (action === "speak" || action === "speak_default") {
      const { text, language } = JSON.parse(String(init?.body));
      asked.push({ action, text, language });
      return Response.json({
        result: { audio: "AA==", type: "audio/wav", language, seconds: 1 },
      });
    }
    return Response.json({ error: "none" }, { status: 404 });
  });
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
  // What Voice offers is read before anything is listened to.
  for (let turn = 0; turn < 5; turn++)
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  const button = () =>
    container.querySelector<HTMLButtonElement>("button[aria-pressed]")!;
  const click = () => act(async () => button().click());
  return { container, button, click };
}

test("Listen reads a text with the standard voice in the text's language when its agent has none, and stops it", async () => {
  played.length = 0;
  const { button, click } = await render({ en: true });
  expect(button().getAttribute("aria-pressed")).toBe("false");
  await click();
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  expect(asked.map((one) => [one.action, one.language])).toEqual([
    ["speak_default", "en"],
  ]);
  expect(played).toHaveLength(1);
  expect(button().getAttribute("aria-pressed")).toBe("true");
  const before = paused;
  await click();
  expect(paused).toBeGreaterThan(before);
  expect(button().getAttribute("aria-pressed")).toBe("false");
  // Heard to its end, it is no longer reading.
  await click();
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  await act(async () => ended?.());
  expect(button().getAttribute("aria-pressed")).toBe("false");
});

test("with no voice of Voice for it, Listen reads nothing and leads to the voice settings", async () => {
  played.length = 0;
  // A standard voice for another language than the text's is no voice for it.
  const { container, click } = await render({ it: true });
  await click();
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  expect(asked).toHaveLength(0);
  expect(played).toHaveLength(0);
  const alert = container.querySelector('[role="alert"]');
  expect(alert?.querySelector("a")?.getAttribute("href")).toBe(VOICE_SETTINGS);
});

test("Listen stays out of sight in its message's row until the message is pointed at or it has the keyboard's focus, and in sight while it reads", async () => {
  played.length = 0;
  const { button, click } = await render({ en: true });
  const look = () => button().className.split(" ");
  expect(look()).toContain("opacity-0");
  expect(look()).toEqual(
    expect.arrayContaining([
      "group-hover/message:opacity-100",
      "focus-visible:opacity-100",
      "aria-pressed:opacity-100",
    ]),
  );
  // Out of sight, it is still there to reach, and reads as before.
  await click();
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  expect(played).toHaveLength(1);
  expect(button().getAttribute("aria-pressed")).toBe("true");
});
