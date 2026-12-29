import { afterAll, afterEach, expect, mock, test } from "bun:test";
import { act, useEffect, useState } from "react";
import { Window } from "happy-dom";
import type { Approval, Chat, ChatSession } from "@zerolux/chat";
import type { Actor } from "./api";

// A browser with a fake microphone and a kernel that transcribes from a script: nothing is
// recorded or heard, no model runs.
const browser = new Window({ url: "https://fixture.example.test" });
let recordings = 0;
class Recorder {
  state = "inactive";
  mimeType = "audio/webm";
  ondataavailable?: (event: { data: Blob }) => void;
  onstop?: () => void;
  constructor(public stream: { getTracks(): { stop(): void }[] }) {}
  start() {
    recordings++;
    this.state = "recording";
  }
  stop() {
    this.state = "inactive";
    this.ondataavailable?.({ data: new Blob(["sound"]) });
    this.onstop?.();
  }
}
class Context {
  createAnalyser = () => ({
    fftSize: 32,
    getFloatTimeDomainData: (samples: Float32Array) => samples.fill(0),
  });
  createMediaStreamSource = () => ({ connect() {} });
  close = async () => {};
}
// The standard voice's audio ends each phrase at once, unless held.
let holding = false;
// The English standard voice as Voice tells it: ready, or how far it is prepared. Spoken once
// ready, each time counted.
let standard: boolean | { done: number; total: number } = true;
let spoken = 0;
// What each session's record holds, served a page at a time as the kernel does.
const records = new Map<
  string,
  { type: string; text?: string; status?: string }[]
>();
class Audio {
  onended?: () => void;
  onerror?: () => void;
  constructor(public src: string) {}
  // Held, a phrase goes on until the test lets it end.
  play() {
    if (!holding) setTimeout(() => this.onended?.(), 0);
    return Promise.resolve();
  }
  pause() {}
}
const globals = {
  window: browser,
  Audio,
  document: browser.document,
  navigator: browser.navigator,
  localStorage: browser.localStorage,
  HTMLElement: browser.HTMLElement,
  Element: browser.Element,
  Node: browser.Node,
  KeyboardEvent: browser.KeyboardEvent,
  getComputedStyle: browser.getComputedStyle.bind(browser),
  matchMedia: browser.matchMedia.bind(browser),
  MutationObserver: browser.MutationObserver,
  ResizeObserver: browser.ResizeObserver,
  HTMLButtonElement: browser.HTMLButtonElement,
  ShadowRoot: browser.ShadowRoot,
  SVGElement: browser.SVGElement,
  Document: browser.Document,
  DocumentFragment: browser.DocumentFragment,
  Event: browser.Event,
  MouseEvent: browser.MouseEvent,
  PointerEvent: browser.PointerEvent,
  FocusEvent: browser.FocusEvent,
  requestAnimationFrame: browser.requestAnimationFrame.bind(browser),
  cancelAnimationFrame: browser.cancelAnimationFrame.bind(browser),
  addEventListener: browser.addEventListener.bind(browser),
  removeEventListener: browser.removeEventListener.bind(browser),
  dispatchEvent: browser.dispatchEvent.bind(browser),
  MediaRecorder: Recorder,
  AudioContext: Context,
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
Object.defineProperty(navigator, "mediaDevices", {
  configurable: true,
  value: {
    getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }),
  },
});

const { createRoot } = await import("react-dom/client");
const { MemoryRouter } = await import("react-router");
const { draftOf, kernelUrl, saveDraft, setKernelFetch } =
  await import("@zerolux/chat");
const { VoiceLineProvider, useLine } = await import("./voice-line");
const { VoiceControls } = await import("./voice-pill");
const { defaultHoldKeys, holdKeys } = await import("./voice-keys");
const { answerMicrophone, hearHost } = await import("./desktop-voice");
let root: ReturnType<typeof createRoot> | undefined;

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  setKernelFetch();
  document.body.replaceChildren();
});
afterAll(async () => {
  await browser.happyDOM.abort();
  for (const [key, descriptor] of previous)
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
});

const wait = (ms = 0) =>
  act(async () => new Promise((resolve) => setTimeout(resolve, ms)));
const session = (id: string, actor: string) =>
  ({
    id,
    actor_id: actor,
    owner_id: "owner",
    title: "work",
    status: "connected",
    created_at: 1,
  }) as ChatSession;
const actors = [
  { id: "owner", name: "owner", kind: "human" },
  { id: "aspen", name: "Aspen", kind: "agent" },
  { id: "birch", name: "Birch", kind: "agent" },
] as Actor[];

async function render(
  said: string[],
  approvals: Approval[] = [],
  outputs: Record<string, { at: number; end: number }> = {},
  readFor = (_text: string): number => 0,
) {
  const sent: { to: string; text: string }[] = [];
  const decided: unknown[][] = [];
  setKernelFetch(async (url) => {
    if (url.endsWith("/ext/zerolux.voice/transcribe"))
      return Response.json({ result: { text: said.shift() ?? "" } });
    // Voice reads with its standard voice, in English.
    if (url.endsWith("/actions"))
      return Response.json({
        actions: ["voices", "speak_default"].map((name) => ({
          extension: "zerolux.voice",
          name,
        })),
      });
    if (url.endsWith("/ext/zerolux.voice/voices"))
      return Response.json({
        result: { voices: [], defaults: { en: standard } },
      });
    if (url.endsWith("/ext/zerolux.voice/speak_default")) {
      if (standard !== true)
        return Response.json({
          result: { language: "en", preparing: standard },
        });
      spoken++;
      return Response.json({
        result: {
          audio: "AA==",
          type: "audio/wav",
          language: "en",
          seconds: 1,
        },
      });
    }
    // Each session's record: nothing in it yet.
    const read = /\/sessions\/(\w+)\/events\?(before|after)=(\d+)/.exec(url);
    if (read) {
      const events = (records.get(read[1]!) ?? []).map((event, at) => ({
        ...event,
        at,
        time: null,
      }));
      const end = events.length;
      const first = read[2] === "before" ? end : Number(read[3]);
      return Response.json({
        events: events.slice(first),
        first,
        next: end,
        end,
      });
    }
    return Response.json({ error: "none" }, { status: 404 });
  });
  const chat = {
    sessions: [session("a", "aspen"), session("b", "birch")],
    approvals,
    conversations: [],
    outputs,
    input: async (record: string | { sessionId: string }, text: string) => {
      sent.push({
        to: typeof record === "string" ? record : record.sessionId,
        text,
      });
      return {};
    },
    decide: async (...args: unknown[]) => void decided.push(args),
  } as unknown as Chat;
  root ??= createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root!.render(
      <MemoryRouter>
        <VoiceLineProvider
          chat={chat}
          workspace="w"
          person="owner"
          actors={actors}
          screen={{ sessionId: "a" }}
          readFor={readFor}
        >
          <Shell chat={chat} />
        </VoiceLineProvider>
      </MemoryRouter>,
    ),
  );
  await wait();
  return { sent, decided };
}
/** The app's bar, the line's own line under it in a narrow window, then the work. */
function Shell({ chat }: { chat: Chat }) {
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  return (
    <>
      <header data-bar>
        <VoiceControls
          chat={chat}
          actors={actors}
          busy={false}
          perform={async () => true}
          slot={slot}
        />
      </header>
      <div ref={setSlot} data-voice-slot />
      <main data-work>
        <p>The session's work.</p>
      </main>
    </>
  );
}
// The hold key chosen now (this system's default): its own modifiers, held.
const key = (type: "keydown" | "keyup", code: string, held = true) =>
  act(async () => {
    const chosen = holdKeys.current().split("+");
    dispatchEvent(
      new KeyboardEvent(type, {
        code,
        key: code === "Escape" ? "Escape" : " ",
        ctrlKey: held && chosen.includes("Ctrl"),
        altKey: held && chosen.includes("Alt"),
        shiftKey: held && chosen.includes("Shift"),
        bubbles: true,
        cancelable: true,
      }),
    );
  });
const pill = () => document.querySelector('[aria-label="Voice line"]');
const state = () =>
  pill()?.querySelector("[data-state]")?.getAttribute("data-state");

/** The line turned on as a person does: its key, tapped once. */
const turnOn = async () => {
  await key("keydown", "Space");
  await wait();
  await key("keyup", "Space");
  // Past the time a second tap would make it hands-free.
  await wait(450);
};
const turnOff = () =>
  act(async () =>
    document.querySelector<HTMLButtonElement>("[data-voice-off]")!.click(),
  );

test("the line turns on by its key and off from its own row, and off it leaves nothing in the bar", async () => {
  await render([]);
  const bar = document.querySelector("[data-bar]")!;
  expect(pill()).toBeNull();
  expect(bar.childElementCount).toBe(0);
  await turnOn();
  expect(pill()).not.toBeNull();
  // Before anything is said, the pill shows where words go: the session on the screen.
  expect(pill()!.querySelector("[data-target]")?.textContent).toContain(
    "Aspen",
  );
  await turnOff();
  expect(pill()).toBeNull();
  expect(bar.childElementCount).toBe(0);
});

test("the held key sends once, to the session on the screen or the one named; a tap or Esc sends nothing", async () => {
  const { sent } = await render(["Run the tests.", "Birch, check the docs."]);
  const before = recordings;
  // A tap: the microphone opens and closes, nothing goes.
  await key("keydown", "Space");
  await wait();
  await key("keyup", "Space");
  await wait(450);
  expect(pill()).not.toBeNull();
  // Held: what is said goes to the session on the screen.
  await key("keydown", "Space");
  await wait();
  expect(state()).toBe("Listening");
  await wait(320);
  await key("keyup", "Space");
  await wait(20);
  expect(sent).toEqual([{ to: "a", text: "Run the tests." }]);
  expect(state()).toBe("Sent");
  // Held again, Esc drops it.
  await key("keydown", "Space");
  await wait(320);
  await key("keydown", "Escape", false);
  await key("keyup", "Space");
  await wait(20);
  expect(sent).toHaveLength(1);
  // A name said first: to that session, by letting go of a modifier.
  await key("keydown", "Space");
  await wait(320);
  await key("keyup", "ShiftLeft", false);
  await wait(20);
  expect(sent).toEqual([
    { to: "a", text: "Run the tests." },
    { to: "b", text: "check the docs." },
  ]);
  expect(recordings - before).toBe(4);
});

test("the request the line read shows its buttons and is answered by voice", async () => {
  const request = {
    id: "r1",
    actor_id: "birch",
    session_id: "b",
    conversation_id: null,
    delivery_id: null,
    kind: "permission",
    summary: "run the tests",
    details: { scopes: ["once", "session"] },
    status: "pending",
    decision: null,
    scope: null,
    reason: null,
    answer: null,
    native_request_id: "native-1",
    created_at: 1,
  } as Approval;
  await render(["For this session."]);
  await turnOn();
  await wait(20);
  // The request comes while the line is on: it is read, then waits for an answer.
  const { sent, decided } = await render(["For this session."], [request]);
  await wait(50);
  // The queue opens by itself, with the request's own buttons.
  const card = document.querySelector("[data-voice-queue] [data-request]");
  expect(card?.querySelectorAll("button").length).toBeGreaterThan(1);
  await key("keydown", "Space");
  await wait(320);
  await key("keyup", "Space");
  await wait(20);
  expect(decided).toEqual([["r1", "allow", { scope: "session" }]]);
  expect(sent).toHaveLength(0);
  // Answered, the queue closes again.
  await render([], [{ ...request, status: "decided" }]);
  await wait(50);
  expect(document.querySelector("[data-voice-queue]")).toBeNull();
});

test("each item in the queue says who, in which session, and what, so sessions of one title differ", async () => {
  records.clear();
  holding = true;
  try {
    await render([]);
    await turnOn();
    await wait(20);
    records.set("a", [{ type: "text", text: "The tests pass. All of them." }]);
    records.set("b", [
      { type: "text", text: "The docs are built." },
      { type: "turn_ended", status: "completed" },
    ]);
    await render([], [], { a: { at: 2, end: 1 }, b: { at: 2, end: 2 } });
    await wait(50);
    // Closed until its number on Voice is pressed.
    expect(document.querySelector("[data-voice-queue]")).toBeNull();
    await act(async () =>
      document.querySelector<HTMLButtonElement>("[data-queue-count]")!.click(),
    );
    await wait(20);
    const rows = [...document.querySelectorAll("[data-voice-queue] li")].map(
      (row) =>
        ["[data-who]", "[data-title]", "[data-about]"].map(
          (part) => row.querySelector(part)?.textContent,
        ),
    );
    // One reads now, the other waits; each by its agent, its title and what it is about. Birch,
    // not on the screen, is heard when its turn ends.
    expect(rows.sort()).toEqual([
      ["Aspen", "work", "The tests pass."],
      ["Birch", "work", "The docs are built."],
    ]);
  } finally {
    holding = false;
  }
});

test("while the voice of what it reads is prepared, the line's row shows how far in place of an error, then reads it", async () => {
  records.clear();
  standard = { done: 1, total: 4 };
  try {
    await render([]);
    await turnOn();
    await wait(20);
    records.set("a", [{ type: "text", text: "The tests pass." }]);
    await render([], [], { a: { at: 2, end: 1 } });
    await wait(50);
    const shown = () =>
      pill()?.querySelector("[data-preparing]")?.getAttribute("data-preparing");
    expect(shown()).toBe("25");
    expect(pill()?.querySelector(".text-destructive")).toBeNull();
    standard = { done: 3, total: 4 };
    await wait(1100);
    expect(shown()).toBe("75");
    const before = spoken;
    standard = true;
    await wait(1200);
    expect(spoken).toBeGreaterThan(before);
    expect(shown()).toBeUndefined();
  } finally {
    standard = true;
    records.clear();
  }
});

test("the words heard show with where they go before they leave, and Esc keeps them in that session's box", async () => {
  const { sent } = await render(["Run the tests."], [], {}, () => 400);
  saveDraft("a", "");
  await key("keydown", "Space");
  await wait(320);
  await key("keyup", "Space");
  await wait(50);
  // Shown, not gone.
  expect(state()).toBe("Sending");
  expect(pill()!.textContent).toContain("Run the tests.");
  expect(pill()!.querySelector("[data-target]")?.textContent).toContain(
    "Aspen",
  );
  expect(sent).toHaveLength(0);
  await key("keydown", "Escape", false);
  await wait(450);
  expect(sent).toHaveLength(0);
  expect(draftOf("a")).toBe("Run the tests.");
  saveDraft("a", "");
});

test("nothing of the line goes into the work: in the bar when wide, on its own line under it when narrow, the same in every state", async () => {
  records.clear();
  for (const width of [1440, 820]) {
    browser.happyDOM.setViewport({ width, height: 900 });
    holding = true;
    try {
      await render(["Run the tests."], [], {}, () => 300);
      const work = () => document.querySelector("[data-work]")!;
      const slot = () => document.querySelector("[data-voice-slot]")!;
      const before = work().outerHTML;
      expect(slot().childElementCount).toBe(0);
      await turnOn();
      await wait(20);
      // Where the line is now, and what is between the bar and the work.
      const strip = slot().firstElementChild;
      const placed = () => {
        expect(work().outerHTML).toBe(before);
        expect(work().previousElementSibling).toBe(slot());
        if (width >= 1024) {
          expect(pill()!.closest("[data-bar]")).not.toBeNull();
          expect(slot().childElementCount).toBe(0);
        } else {
          // One line under the bar, the same one whatever the line says.
          expect(pill()!.closest("[data-bar]")).toBeNull();
          expect(slot().childElementCount).toBe(1);
          expect(slot().firstElementChild).toBe(strip);
          expect(strip!.contains(pill())).toBe(true);
        }
      };
      placed();
      await key("keydown", "Space");
      await wait(320);
      expect(state()).toBe("Listening");
      placed();
      await key("keyup", "Space");
      await wait(50);
      expect(state()).toBe("Sending");
      placed();
      records.set("a", [{ type: "text", text: "The tests pass." }]);
      records.set("b", [{ type: "turn_ended", status: "completed" }]);
      await render([], [], { a: { at: 2, end: 1 }, b: { at: 2, end: 1 } });
      await wait(400);
      expect(state()).toBe("Speaking");
      await act(async () =>
        document
          .querySelector<HTMLButtonElement>("[data-queue-count]")!
          .click(),
      );
      await wait(20);
      // The queue opens in a layer of its own, outside the bar, the line's line and the work.
      expect(
        document
          .querySelector("[data-voice-queue]")!
          .closest("[data-work], [data-bar], [data-voice-slot]"),
      ).toBeNull();
      placed();
      await turnOff();
      await wait(20);
      expect(slot().childElementCount).toBe(0);
      expect(work().outerHTML).toBe(before);
    } finally {
      holding = false;
      records.clear();
      await act(async () => root?.unmount());
      root = undefined;
    }
  }
  browser.happyDOM.setViewport({ width: 1024, height: 768 });
});

test("with the key held by the desktop for every app, the window leaves it to the desktop", async () => {
  const before = recordings;
  hearHost({ kind: "keys", held: holdKeys.current(), failed: null });
  try {
    const { sent } = await render(["Run the tests."]);
    await key("keydown", "Space");
    await wait(320);
    await key("keyup", "Space");
    await wait(20);
    expect(pill()).toBeNull();
    expect(recordings).toBe(before);
    expect(sent).toEqual([]);
  } finally {
    await act(async () => hearHost({ kind: "keys", held: null, failed: null }));
  }
  // Not held any more, as where another app holds it: the window's own key talks again.
  await key("keydown", "Space");
  await wait(20);
  expect(state()).toBe("Listening");
  await key("keyup", "Space");
});

test("words said to no session show as kept in the queue, until they are put in the box of the session on the screen or discarded", async () => {
  // Kept by the line before, under the workspace and the person: after a restart too.
  const place = JSON.stringify(["voice", `${kernelUrl()} w`, "owner"]);
  saveDraft("a", "");
  saveDraft(place, "Remember the release notes.");
  await render([]);
  await turnOn();
  const open = () =>
    act(async () =>
      document.querySelector<HTMLButtonElement>("[data-queue-count]")!.click(),
    );
  const kept = () => document.querySelector("[data-voice-queue] [data-kept]");
  await open();
  expect(kept()?.textContent).toContain("Remember the release notes.");
  // A tap on it: into the box of the session on the screen, and kept nowhere else.
  await act(async () =>
    kept()!.querySelector<HTMLButtonElement>("[data-place]")!.click(),
  );
  expect(draftOf("a")).toBe("Remember the release notes.");
  expect(draftOf(place)).toBe("");
  expect(kept()).toBeNull();
  saveDraft("a", "");
  // Discarded: gone from where it was kept. The window opens again with other words kept.
  await act(async () => root?.unmount());
  root = undefined;
  saveDraft(place, "Check the docs.");
  await render([]);
  await turnOn();
  await open();
  const discard = [...kept()!.querySelectorAll("button")].find(
    (button) => button.textContent === "Discard",
  )!;
  await act(async () => discard.click());
  expect(draftOf(place)).toBe("");
  expect(draftOf("a")).toBe("");
  expect(kept()).toBeNull();
});

test("in the desktop behind other apps, the key held anywhere talks through the pill's microphone, and the pill is told the line", async () => {
  // The host, as the desktop is: what the window tells it, and a pill that records for it.
  const told: { kind: string; on?: boolean; state?: unknown }[] = [];
  const heard: string[] = [];
  const pill = answerMicrophone(
    {
      start: async () => void heard.push("start"),
      stop: async () => {
        heard.push("stop");
        return new Blob(["sound"], { type: "audio/webm" });
      },
      cancel: () => heard.push("cancel"),
      level: () => -20,
    },
    async (message) => hearHost(message),
    5,
  );
  void mock.module("@tauri-apps/api/core", () => ({
    invoke: async (
      _command: string,
      { message }: { message: { kind: string; id: number; action: string } },
    ) => {
      told.push(message);
      if (message.kind === "mic")
        void pill(message as Parameters<typeof pill>[0]);
      return { held: null, failed: null };
    },
  }));
  void mock.module("@tauri-apps/api/webviewWindow", () => ({
    getCurrentWebviewWindow: () => ({ listen: async () => () => {} }),
  }));
  Object.assign(browser, { zeroluxDesktop: { platform: "macos" } });
  const focus = document.hasFocus;
  document.hasFocus = () => false;
  const before = recordings;
  try {
    const { sent } = await render(["Run the tests."]);
    await act(async () => hearHost({ kind: "act", action: "press" }));
    await wait(320);
    await act(async () => hearHost({ kind: "act", action: "release" }));
    await wait(30);
    expect(sent).toEqual([{ to: "a", text: "Run the tests." }]);
    expect(heard).toEqual(["start", "stop"]);
    // Nothing was recorded in the window itself.
    expect(recordings).toBe(before);
    const states = () => told.filter((message) => message.kind === "state");
    expect(states().at(-1)).toMatchObject({ on: true });
    // Turned off from the pill: the host is told the line is gone.
    await act(async () => hearHost({ kind: "act", action: "off" }));
    expect(states().at(-1)).toMatchObject({ on: false, state: null });
  } finally {
    document.hasFocus = focus;
    Reflect.deleteProperty(browser, "zeroluxDesktop");
  }
});

test("Settings says when the key chosen cannot be held in other apps, and only for that key", async () => {
  const { VoiceLineSettings } = await import("./VoiceSettings");
  setKernelFetch(async () => Response.json({ error: "none" }, { status: 404 }));
  root ??= createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root!.render(
      <MemoryRouter>
        <VoiceLineSettings />
      </MemoryRouter>,
    ),
  );
  const failed = () => document.querySelector("[data-keys-failed]");
  expect(failed()).toBeNull();
  await act(async () =>
    hearHost({
      kind: "keys",
      held: null,
      failed: { keys: holdKeys.current(), error: "taken" },
    }),
  );
  expect(failed()).not.toBeNull();
  // Another key chosen: what failed was the other one.
  await act(async () => holdKeys.set("Ctrl+Alt+K"));
  expect(failed()).toBeNull();
  await act(async () => {
    holdKeys.set(defaultHoldKeys());
    hearHost({ kind: "keys", held: null, failed: null });
  });
});

test("Settings shows each standard voice as Voice tells it, also after the page is opened again: ready, prepared and how far, or to download with why it stopped", async () => {
  const { VoiceLineSettings } = await import("./VoiceSettings");
  const { uiNotice } = await import("@zerolux/chat");
  let defaults: Record<string, unknown> = {
    en: true,
    it: { done: 25, total: 100, error: null },
  };
  const asked: unknown[] = [];
  setKernelFetch(async (url, init) => {
    if (url.endsWith("/actions"))
      return Response.json({
        actions: ["transcribe", "voices", "download_default"].map((name) => ({
          extension: "zerolux.voice",
          name,
        })),
      });
    if (url.endsWith("/ext/zerolux.voice/voices"))
      return Response.json({ result: { voices: [], defaults } });
    if (url.endsWith("/ext/zerolux.voice/download_default")) {
      asked.push(JSON.parse(String(init?.body)));
      defaults = { ...defaults, it: { done: 25, total: 100, error: null } };
      return Response.json({ result: { defaults } });
    }
    return Response.json({ error: "none" }, { status: 404 });
  });
  const open = async () => {
    root ??= createRoot(
      document.body.appendChild(document.createElement("div")),
    );
    await act(async () =>
      root!.render(
        <MemoryRouter>
          <VoiceLineSettings />
        </MemoryRouter>,
      ),
    );
    await wait(20);
    await wait(20);
  };
  const row = (language: string) =>
    document.querySelector(`[data-standard="${language}"]`);
  await open();
  expect(row("en")?.getAttribute("data-state")).toBe("ready");
  expect(row("it")?.getAttribute("data-state")).toBe("preparing");
  expect(
    row("it")?.querySelector("[data-prepared]")?.getAttribute("data-prepared"),
  ).toBe("25");
  // Its preparation stops: Voice says so, and why.
  defaults = {
    ...defaults,
    it: { done: 25, total: 100, error: "fixture reason" },
  };
  await act(async () =>
    uiNotice({
      type: "extension.event",
      extension: "zerolux.voice",
      event: "zerolux.voice/changed",
      payload: null,
    } as Parameters<typeof uiNotice>[0]),
  );
  await wait(20);
  expect(row("it")?.getAttribute("data-state")).toBe("download");
  expect(row("it")?.querySelector('[role="alert"]')).not.toBeNull();
  await act(async () =>
    row("it")!.querySelector<HTMLButtonElement>("button")!.click(),
  );
  await wait(20);
  expect(asked).toEqual([{ language: "it" }]);
  expect(row("it")?.getAttribute("data-state")).toBe("preparing");
  // Opened again, it says the same: what Voice says, not what the page remembered.
  await act(async () => root!.unmount());
  root = undefined;
  await open();
  expect(row("it")?.getAttribute("data-state")).toBe("preparing");
});

test("off a Mac, AltGr Space turns nothing on, even with Ctrl Alt Space chosen, and the space is typed", async () => {
  Object.assign(browser, { zeroluxDesktop: { platform: "windows" } });
  await act(async () => holdKeys.set("Ctrl+Alt+Space"));
  try {
    await render([]);
    const box = document.body.appendChild(document.createElement("textarea"));
    const altGr = new KeyboardEvent("keydown", {
      code: "Space",
      key: " ",
      ctrlKey: true,
      altKey: true,
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(altGr, "getModifierState", {
      value: (state: string) => state === "AltGraph",
    });
    await act(async () => void box.dispatchEvent(altGr));
    await wait(20);
    expect(altGr.defaultPrevented).toBe(false);
    expect(pill()).toBeNull();
    box.remove();
  } finally {
    await act(async () => holdKeys.set(defaultHoldKeys()));
    Reflect.deleteProperty(browser, "zeroluxDesktop");
  }
});

test("the line is told of the requests still waiting only, and again only when what it knows changes", async () => {
  setKernelFetch(async () => Response.json({ error: "none" }, { status: 404 }));
  // What the line is told of the workspace, each time it is.
  const told: { approvals: readonly { id: string }[] }[] = [];
  function Told() {
    const line = useLine();
    useEffect(() => {
      if (!line) return;
      const update = line.update;
      line.update = (world) => {
        told.push(world);
        update(world);
      };
      return () => {
        line.update = update;
      };
    }, [line]);
    return null;
  }
  const request = (id: string, status: string) =>
    ({
      id,
      actor_id: "birch",
      session_id: "b",
      conversation_id: null,
      delivery_id: null,
      kind: "permission",
      summary: "run the tests",
      details: { scopes: ["once"] },
      status,
      decision: null,
      scope: null,
      reason: null,
    }) as unknown as Approval;
  const sessions = [session("a", "aspen"), session("b", "birch")];
  const outputs = {};
  const draw = (approvals: Approval[]) =>
    act(async () =>
      (root ??= createRoot(
        document.body.appendChild(document.createElement("div")),
      )).render(
        <VoiceLineProvider
          chat={{ sessions, approvals, outputs } as unknown as Chat}
          workspace="w"
          person="owner"
          actors={actors}
          screen={{ sessionId: "a" }}
        >
          <Told />
        </VoiceLineProvider>,
      ),
    );
  const ids = () => told.at(-1)?.approvals.map((one) => one.id);

  // One waits; the others were answered long ago.
  const answered = [request("old-1", "approved"), request("old-2", "denied")];
  await draw([...answered, request("r1", "pending")]);
  await wait();
  expect(ids()).toEqual(["r1"]);
  const times = told.length;

  // Drawn again as it is, and with one more answered since: nothing the line knows changed.
  await draw([...answered, request("r1", "pending")]);
  await draw([
    ...answered,
    request("old-3", "approved"),
    request("r1", "pending"),
  ]);
  expect(told).toHaveLength(times);

  // The one that waited is answered: now it is told.
  await draw([...answered, request("r1", "approved")]);
  expect(told).toHaveLength(times + 1);
  expect(ids()).toEqual([]);
});
