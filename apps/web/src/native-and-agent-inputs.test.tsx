import { afterAll, afterEach, expect, mock, test } from "bun:test";

import { Window } from "happy-dom";
import { act, createElement, useState } from "react";

// A browser with a fake microphone: nothing is recorded, no model runs.
const browser = new Window({ url: "https://fixture.example.test" });
class Recorder {
  state = "inactive";
  mimeType = "audio/webm";
  ondataavailable?: (event: { data: Blob }) => void;
  onstop?: () => void;
  constructor(public stream: { getTracks(): { stop(): void }[] }) {}
  start() {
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
const globals = {
  window: browser,
  document: browser.document,
  navigator: browser.navigator,
  localStorage: browser.localStorage,
  HTMLElement: browser.HTMLElement,
  HTMLTextAreaElement: browser.HTMLTextAreaElement,
  Element: browser.Element,
  Node: browser.Node,
  KeyboardEvent: browser.KeyboardEvent,
  getComputedStyle: browser.getComputedStyle.bind(browser),
  matchMedia: browser.matchMedia.bind(browser),
  MutationObserver: browser.MutationObserver,
  ResizeObserver: browser.ResizeObserver,
  IntersectionObserver: browser.IntersectionObserver,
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

// No LiveKit: the kernel speaks through fetch only.
mock.module("../../../packages/chat/src/realtime", () => ({
  connectRealtime: (handlers: { status: (s: string) => void }) => {
    handlers.status("live");
    return () => {};
  },
}));
const { createRoot } = await import("react-dom/client");
const { MemoryRouter } = await import("react-router");
const {
  currentDrafts,
  forgetUnsent,
  saveDraft,
  setKernelFetch,
  unsentFor,
  useChat,
} = await import("@zerolux/chat");
const { NativeSessionView } = await import("./Console");
const { AgentThread } = await import("./AgentThread");
let root: { render(node: unknown): void; unmount(): void } | undefined;

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  setKernelFetch();
  document.body.replaceChildren();
  for (const key of Object.keys(currentDrafts())) saveDraft(key, "");
  for (const input of unsentFor("https://fixture.example.test"))
    forgetUnsent(input.id);
});
afterAll(async () => {
  await browser.happyDOM.abort();
  for (const [key, descriptor] of previous)
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
});
const wait = (ms = 0) =>
  act(async () => new Promise((resolve) => setTimeout(resolve, ms)));

test("words dictated for a native session the kernel would not open stay in its box, not only on an error line", async () => {
  setKernelFetch(async (url: string) => {
    // The workspace transcribes.
    if (url.endsWith("/actions"))
      return Response.json({
        actions: [{ extension: "zerolux.voice", name: "transcribe" }],
      });
    if (url.endsWith("/ext/zerolux.voice/transcribe"))
      return Response.json({ result: { text: "Fix the parser test." } });
    if (url.includes("/events"))
      return Response.json({ events: [], first: 0, next: 0, end: 0 });
    return Response.json({ error: "none" }, { status: 404 });
  });
  const attempts: string[] = [];
  const chat = {
    conversations: [],
    sentInputs: () => [],
    // Opening the session in the workspace fails: the kernel is away, or refuses it.
    async continueNative(_id: string, text: string) {
      attempts.push(text);
      throw new Error("The kernel did not answer.");
    },
  };
  const errors: string[] = [];
  // As the app's own perform: an error is shown, the action reports false.
  const perform = async (operation: () => Promise<void>) => {
    try {
      await operation();
      return true;
    } catch (e) {
      errors.push(String(e));
      return false;
    }
  };
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root!.render(
      createElement(
        MemoryRouter,
        null,
        createElement(NativeSessionView, {
          native: {
            id: "n-cedar",
            harness: "claude-code",
            title: "Refactor the parser",
            workspace: "/tmp/cedar",
            last_activity_at: 1_000,
            native_session_id: "native-cedar",
            availability: "attachable",
            can_create_context: true,
            reason: null,
          } as never,
          chat: chat as never,
          busy: false,
          perform,
        }),
      ),
    ),
  );
  await wait(20);
  const button = (label: string) =>
    document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
  // Dictate tapped (a keyboard click), then the primary button writes what was said.
  await act(async () => button("Dictate").click());
  await wait(20);
  await act(async () => button("Write it").click());
  await wait(50);
  const box = document.querySelector("textarea")!;
  expect(box.value).toBe("Fix the parser test.");
  await act(async () => button("Send").click());
  await wait(50);
  expect(attempts).toEqual(["Fix the parser test."]);
  expect(errors).toHaveLength(1);
  // Nothing went: the words wait in the session's box (and its saved draft).
  expect([box.value, JSON.stringify(currentDrafts())].join(" ")).toContain(
    "Fix the parser test.",
  );
});

test("words the voice line could not deliver to a native session are kept and shown on that session's page, to send again or let go", async () => {
  const native = {
    id: "n-cedar",
    harness: "claude-code",
    title: "Refactor the parser",
    workspace: "/tmp/cedar",
    last_activity_at: 1_000,
    native_session_id: "native-cedar",
    availability: "attachable",
    can_create_context: true,
    reason: null,
  };
  setKernelFetch(async (url: string, init?: RequestInit) => {
    // Opening the native session in the workspace fails: the kernel is away.
    if (init?.method === "POST" && url.endsWith("/sessions/attach"))
      return Response.json({ error: "unavailable" }, { status: 503 });
    if (url.includes("/events"))
      return Response.json({ events: [], first: 0, next: 0, end: 0 });
    return Response.json({
      conversations: [],
      approvals: [],
      sessions: [],
      actions: [],
    });
  });
  let chat!: ReturnType<typeof useChat>;
  const perform = async () => true;
  function Page() {
    chat = useChat(true, "https://fixture.example.test");
    return createElement(
      MemoryRouter,
      null,
      createElement(NativeSessionView, {
        native: native as never,
        chat: chat as never,
        busy: false,
        perform,
      }),
    );
  }
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root!.render(createElement(Page)));
  await wait(20);
  // What the voice line does with words said to a native session (voice-route.ts:132).
  await act(async () => {
    await chat
      .input(
        {
          sessionId: native.id,
          native: true,
          nativeIdentity: {
            harness: "claude-code",
            native_session_id: native.native_session_id,
          },
        },
        "Fix the parser test.",
        "queue",
      )
      .catch(() => undefined);
  });
  await wait(20);
  // Kept by the client as a failed input of the native session...
  expect(
    chat!.sentInputs(native.id, [], []).map((i) => [i.text, i.status]),
  ).toEqual([["Fix the parser test.", "failed"]]);
  // ...and found again where the person looks for it: that session's page.
  expect(document.body.textContent).toContain("Fix the parser test.");
});

test("words written to an agent with no session, that its kernel did not take, show on its page to send again or let go", async () => {
  const aspen = {
    id: "aspen",
    name: "aspen",
    kind: "agent",
    owner_id: null,
    harness: "pi",
  };
  setKernelFetch(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST" && url.endsWith("/actors/aspen/input"))
      return Response.json({ error: "unavailable" }, { status: 503 });
    if (url.includes("/thread"))
      return Response.json({ chapters: [], current: null });
    return Response.json({
      conversations: [],
      approvals: [],
      sessions: [],
      actions: [],
    });
  });
  function Page() {
    const chat = useChat(true, "https://fixture.example.test");
    return createElement(
      MemoryRouter,
      { initialEntries: ["/agents/aspen"] },
      createElement(AgentThread, {
        agent: aspen as never,
        chat,
        actors: [aspen as never],
        busy: false,
        perform: async () => true,
      }),
    );
  }
  const show = async () => {
    root = createRoot(document.body.appendChild(document.createElement("div")));
    await act(async () => root!.render(createElement(Page)));
    await wait(20);
  };
  await show();
  const box = document.querySelector("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value",
    )!.set!.call(box, "Start on the parser.");
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () =>
    document
      .querySelector<HTMLButtonElement>('button[aria-label="Send"]')!
      .click(),
  );
  await wait(20);
  expect(document.querySelector("textarea")!.value).toBe("");
  expect(document.body.textContent).toContain("Start on the parser.");
  // The page opened again finds them there.
  await act(async () => root!.unmount());
  document.body.replaceChildren();
  await show();
  expect(document.body.textContent).toContain("Start on the parser.");
});

test("words go to the session its page or chapter shows, though another of its agent worked last; on the agent's page, to the agent", async () => {
  const aspen = {
    id: "aspen",
    name: "aspen",
    kind: "agent",
    owner_id: "owner",
    harness: "pi",
    folder: "/tmp/aspen",
  };
  const actors = [{ id: "owner", name: "Owner", kind: "human" }, aspen];
  const session = (id: string) => ({
    id,
    actor_id: "aspen",
    owner_id: "owner",
    harness: "pi",
    native_session_id: `native-${id}`,
    title: id,
    workspace: "/tmp/aspen",
    status: "connected",
    created_at: 1,
  });
  const chapter = (id: string) => ({
    session_id: id,
    folder: "/tmp/aspen",
    harness: "pi",
    status: "connected",
    stopped: false,
    started_at: 1,
    last_at: 2,
    title: id,
  });
  const written: { path: string; body: Record<string, unknown> }[] = [];
  setKernelFetch(async (url: string, init?: RequestInit) => {
    const { pathname } = new URL(url, "https://fixture.example.test");
    if (init?.method === "POST" && pathname.endsWith("/input")) {
      written.push({
        path: pathname.replace(/^.*?(?=\/(?:actors|sessions)\/)/, ""),
        body: JSON.parse(String(init.body)),
      });
      return Response.json({ session: session("newer"), created: false });
    }
    // The newer one worked last: the agent's words go on there.
    if (pathname.endsWith("/actors/aspen/thread"))
      return Response.json({
        chapters: [chapter("older"), chapter("newer")],
        current: "newer",
      });
    if (pathname.endsWith("/events"))
      return Response.json({ events: [], first: 0, next: 0, end: 0 });
    if (pathname.endsWith("/sessions"))
      return Response.json({ sessions: [session("older"), session("newer")] });
    if (pathname.endsWith("/conversations"))
      return Response.json({ conversations: [] });
    if (pathname.endsWith("/approvals"))
      return Response.json({ approvals: [] });
    return Response.json({ error: "none" }, { status: 404 });
  });
  function Page({ own }: { own?: string }) {
    const chat = useChat(true, "https://fixture.example.test");
    return createElement(AgentThread, {
      agent: aspen as never,
      session: own,
      chat,
      actors: actors as never,
      busy: false,
      perform: async (operation: () => Promise<void>) => {
        await operation();
        return true;
      },
    });
  }
  const close = async () => {
    await act(async () => root?.unmount());
    root = undefined;
    document.body.replaceChildren();
  };
  const show = async (address: string, own?: string) => {
    await close();
    root = createRoot(document.body.appendChild(document.createElement("div")));
    await act(async () =>
      root!.render(
        createElement(
          MemoryRouter,
          { initialEntries: [address] },
          createElement(Page, { own }),
        ),
      ),
    );
    await wait(30);
  };
  const box = () => document.querySelector("textarea")!;
  const type = (text: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      )!.set!.call(box(), text);
      box().dispatchEvent(new Event("input", { bubbles: true }));
    });
  const send = async (text: string) => {
    await type(text);
    await act(async () =>
      document
        .querySelector<HTMLButtonElement>('button[aria-label="Send"]')!
        .click(),
    );
    await wait(20);
    return written.at(-1);
  };

  await show("/console/older", "older");
  expect(await send("To the older one")).toMatchObject({
    path: "/sessions/older/input",
    body: { text: "To the older one" },
  });
  // What is not sent stays with that session: the agent's other one does not show it.
  await type("Not sent yet");
  await show("/console/newer", "newer");
  expect(box().value).toBe("");
  await show("/console/older", "older");
  expect(box().value).toBe("Not sent yet");

  await show("/agents/aspen?session=older");
  expect(await send("To the chapter")).toMatchObject({
    path: "/sessions/older/input",
  });
  await show("/agents/aspen");
  expect(await send("To the agent")).toMatchObject({
    path: "/actors/aspen/input",
  });

  expect(written).toHaveLength(3);
});

test("a session of one's agent is made its main one beside its box, in the Console and on the agent's page, and then says so", async () => {
  const actors = [
    { id: "owner", name: "Owner", kind: "human" },
    {
      id: "aspen",
      name: "aspen",
      kind: "agent",
      owner_id: "owner",
      harness: "pi",
      folder: "/tmp/aspen",
      main_session_id: "newer" as string | null,
    },
  ];
  const session = (id: string) => ({
    id,
    actor_id: "aspen",
    owner_id: "owner",
    harness: "pi",
    native_session_id: `native-${id}`,
    title: id,
    workspace: "/tmp/aspen",
    status: "connected",
    archived_at: null,
    parent_session_id: null,
    created_at: 1,
  });
  const chosen: unknown[] = [];
  setKernelFetch(async (url: string, init?: RequestInit) => {
    const { pathname } = new URL(url, "https://fixture.example.test");
    if (init?.method === "PUT" && pathname.endsWith("/main-session")) {
      const body = JSON.parse(String(init.body));
      chosen.push([pathname.replace(/^.*(?=\/actors\/)/, ""), body]);
      actors[1] = { ...actors[1]!, main_session_id: body.session_id };
      return Response.json({ actor: actors[1] });
    }
    if (pathname.endsWith("/thread"))
      return Response.json({
        chapters: ["older", "newer"].map((id) => ({
          session_id: id,
          folder: "/tmp/aspen",
          harness: "pi",
          status: "connected",
          stopped: false,
          started_at: 1,
          last_at: 2,
          title: id,
        })),
        current: actors[1]!.main_session_id,
      });
    if (pathname.endsWith("/events"))
      return Response.json({ events: [], first: 0, next: 0, end: 0 });
    if (pathname.endsWith("/sessions"))
      return Response.json({ sessions: [session("older"), session("newer")] });
    if (pathname.endsWith("/conversations"))
      return Response.json({ conversations: [] });
    if (pathname.endsWith("/approvals"))
      return Response.json({ approvals: [] });
    return Response.json({ error: "none" }, { status: 404 });
  });
  function Page({ own }: { own?: string }) {
    const chat = useChat(true, "https://fixture.example.test");
    // As the app's own perform: once done, the workspace is read again.
    const [, read] = useState(0);
    return createElement(AgentThread, {
      agent: actors[1] as never,
      session: own,
      chat,
      actors: actors as never,
      busy: false,
      perform: async (operation: () => Promise<void>) => {
        await operation();
        read((now) => now + 1);
        return true;
      },
    });
  }
  const show = async (address: string, own?: string) => {
    await act(async () => root?.unmount());
    document.body.replaceChildren();
    root = createRoot(document.body.appendChild(document.createElement("div")));
    await act(async () =>
      root!.render(
        createElement(
          MemoryRouter,
          { initialEntries: [address] },
          createElement(Page, { own }),
        ),
      ),
    );
    await wait(30);
  };
  const make = () =>
    [...document.querySelectorAll("button")].find((button) =>
      button.title.endsWith("go on in this session"),
    );
  await show("/console/newer", "newer");
  expect(make()).toBeUndefined();
  for (const [address, own, id] of [
    ["/console/older", "older", "older"],
    ["/agents/aspen?session=newer", undefined, "newer"],
  ] as const) {
    await show(address, own);
    await act(async () => make()!.click());
    await wait(30);
    expect(chosen.at(-1)).toEqual([
      "/actors/aspen/main-session",
      { session_id: id },
    ]);
    expect(make()).toBeUndefined();
  }
  expect(chosen).toHaveLength(2);
});
