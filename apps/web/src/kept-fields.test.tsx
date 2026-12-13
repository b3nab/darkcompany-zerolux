import { afterAll, expect, test } from "bun:test";

import { Window } from "happy-dom";
const browser = new Window({ url: "https://fixture.example.test" });
const previous = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  window: browser,
  document: browser.document,
  navigator: browser.navigator,
  matchMedia: browser.matchMedia.bind(browser),
  getComputedStyle: browser.getComputedStyle.bind(browser),
  requestAnimationFrame: browser.requestAnimationFrame.bind(browser),
  cancelAnimationFrame: browser.cancelAnimationFrame.bind(browser),
  HTMLElement: browser.HTMLElement,
  HTMLInputElement: browser.HTMLInputElement,
  Element: browser.Element,
  Node: browser.Node,
  ShadowRoot: browser.ShadowRoot,
  ResizeObserver: browser.ResizeObserver,
  IS_REACT_ACT_ENVIRONMENT: true,
})) {
  previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { configurable: true, value });
}
afterAll(() => {
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { setKernelFetch, setKernelUrl } = await import("@zerolux/chat");
const { SessionQueue } = await import("./SessionQueue");
const { SessionTriggers } = await import("./SessionTriggers");
const { AskOnTheSide } = await import("./SessionFork");

async function shown(node: React.ReactNode) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(node));
  return {
    field: () => document.body.querySelector("textarea"),
    press: (label: string) =>
      act(async () =>
        [...document.body.querySelectorAll("button")]
          .find((button) => button.textContent === label)!
          .click(),
      ),
    close: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

async function type(field: HTMLTextAreaElement, text: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      Object.getPrototypeOf(field),
      "value",
    )!.set!.call(field, text);
    field.dispatchEvent(
      new browser.Event("input", { bubbles: true }) as unknown as Event,
    );
  });
}

const done = async () => true;
const item = (id: string, text: string) => ({
  id,
  text,
  images: [],
  created_at: 1,
  author_id: "owner",
});

test("a queued input being rewritten is found again open with its words; cancelled, nothing is kept", async () => {
  const queue = (
    <SessionQueue
      queue={[item("q-aspen", "Run the tests")]}
      steering={[]}
      busy={false}
      act={{ edit: done, remove: done, send: done, order: done, clear: done }}
    />
  );
  const first = await shown(queue);
  await act(async () =>
    document.body
      .querySelector<HTMLButtonElement>('button[aria-label="Edit"]')!
      .click(),
  );
  await type(first.field()!, "Run the tests, then the linter");
  // The person leaves the session, then comes back to it.
  await first.close();
  const again = await shown(queue);
  expect(again.field()?.value).toBe("Run the tests, then the linter");
  await again.press("Cancel");
  await again.close();
  const after = await shown(queue);
  expect(after.field()).toBeNull();
  await after.close();
});

test("a question on the side is found again in its session; asked, nothing is kept", async () => {
  const asked: string[] = [];
  const ask = (session: string) => (
    <AskOnTheSide
      session={session}
      open
      close={() => {}}
      fork={async (_, text) => {
        asked.push(text!);
        return true;
      }}
      busy={false}
    />
  );
  const first = await shown(ask("s-aspen"));
  await type(first.field()!, "Why the parser?");
  await first.close();
  const other = await shown(ask("s-birch"));
  expect(other.field()?.value).toBe("");
  await other.close();
  const again = await shown(ask("s-aspen"));
  expect(again.field()?.value).toBe("Why the parser?");
  await again.press("Ask in a new session");
  expect(asked).toEqual(["Why the parser?"]);
  await again.close();
  const after = await shown(ask("s-aspen"));
  expect(after.field()?.value).toBe("");
  await after.close();
});

test("what is written of a trigger is found again open in its session; saved or cancelled, nothing is kept", async () => {
  setKernelUrl("https://fixture.example.test");
  const created: unknown[] = [];
  setKernelFetch(async (_url, init) => {
    if (init?.method === "POST") created.push(JSON.parse(String(init.body)));
    return Response.json({ triggers: [] });
  });
  const triggers = (
    <SessionTriggers
      session={{ id: "s-aspen" } as never}
      revision={0}
      busy={false}
      perform={async (operation) => {
        await operation();
        return true;
      }}
    />
  );
  const settle = () => act(async () => await new Promise((r) => setTimeout(r)));
  try {
    const first = await shown(triggers);
    await settle();
    expect(first.field()).toBeNull();
    await first.press("Listen for CI");
    const offered = first.field()!.value;
    await type(first.field()!, "Fix it, then run the linter");
    // The person leaves the session, then comes back to it: the form is open with its words.
    await first.close();
    const again = await shown(triggers);
    await settle();
    expect(again.field()?.value).toBe("Fix it, then run the linter");
    await again.press("Cancel");
    await again.close();
    // Let go: nothing waits, and a new one starts as it is offered.
    const after = await shown(triggers);
    await settle();
    expect(after.field()).toBeNull();
    await after.press("Listen for CI");
    expect(after.field()?.value).toBe(offered);
    await type(after.field()!, "Only tell me");
    await after.press("Save");
    await settle();
    expect(created).toHaveLength(1);
    await after.close();
    // Saved: nothing waits either.
    const saved = await shown(triggers);
    await settle();
    expect(saved.field()).toBeNull();
    await saved.close();
  } finally {
    setKernelFetch();
    setKernelUrl("");
  }
});
