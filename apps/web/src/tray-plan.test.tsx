import { afterAll, afterEach, expect, test } from "bun:test";
import { act } from "react";
import { Window } from "happy-dom";
import type { Subscription } from "@zerolux/chat";

// `bun run test` uses --parallel: every file has its own globals and module registry.
const browser = new Window({ url: "https://fixture.example.test" });
const globals = {
  window: browser,
  document: browser.document,
  navigator: browser.navigator,
  Node: browser.Node,
  Element: browser.Element,
  HTMLElement: browser.HTMLElement,
  HTMLButtonElement: browser.HTMLButtonElement,
  HTMLIFrameElement: browser.HTMLIFrameElement,
  MutationObserver: browser.MutationObserver,
  getComputedStyle: browser.getComputedStyle.bind(browser),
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
const { setKernelFetch } = await import("@zerolux/chat");
const { TrayPlan } = await import("./TrayPanel");
let root: ReturnType<typeof createRoot> | undefined;

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
  setKernelFetch();
});
afterAll(async () => {
  await browser.happyDOM.abort();
  for (const [key, descriptor] of previous)
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
});

const KERNEL = "http://192.0.2.10:4310";
const now = Date.now();
const DAY = 86_400_000;
const plan = (fields: Partial<Subscription>): Subscription => ({
  id: "chatgpt:owner@example.test",
  provider: "chatgpt",
  plan: "prolite",
  account: null,
  allowed: true,
  limits: [
    {
      kind: "weekly_all",
      group: "weekly",
      label: null,
      percent: 11,
      resets_at: now + 6 * DAY,
      severity: null,
      active: true,
    },
  ],
  extra_usage: null,
  credits: null,
  resets: null,
  updated_at: now,
  error: null,
  ...fields,
});
async function show(subscription: Subscription, read?: () => Promise<void>) {
  const container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () =>
    root!.render(
      <TrayPlan
        subscription={subscription}
        kernel={KERNEL}
        now={now}
        read={read}
      />,
    ),
  );
  return container;
}
const click = (button: Element | undefined) =>
  act(async () => (button as HTMLButtonElement).click());

test("an earned reset is spent only once its Use is confirmed, it is the one chosen, and the plans are read again", async () => {
  const sent: { path: string; body: unknown }[] = [];
  setKernelFetch(async (url, init) => {
    sent.push({
      path: new URL(url).pathname,
      body: JSON.parse(String(init?.body)),
    });
    return Response.json({ outcome: "reset" });
  });
  const credit = (id: string) => ({
    id,
    title: null,
    description: null,
    expires_at: now + 12 * DAY,
    kind: "codex_rate_limits",
  });
  let reads = 0;
  const card = await show(
    plan({
      resets: { available: 2, credits: [credit("first"), credit("second")] },
    }),
    async () => void reads++,
  );
  // Closed, the card offers no reset to use.
  expect(card.querySelectorAll("li")).toHaveLength(0);
  await click(card.querySelector("[aria-expanded]")!);
  const rows = () => [...card.querySelectorAll("li")];
  const buttons = (row: number) => [...rows()[row]!.querySelectorAll("button")];
  expect(rows()).toHaveLength(2);

  // Use asks once more; taking it back spends nothing.
  await click(buttons(1)[0]);
  expect(buttons(1)).toHaveLength(2);
  await click(buttons(1)[0]);
  expect(buttons(1)).toHaveLength(1);
  expect(sent).toEqual([]);

  await click(buttons(1)[0]);
  await click(buttons(1)[1]);
  expect(sent).toEqual([
    {
      path: "/api/subscriptions/chatgpt%3Aowner%40example.test/reset",
      body: { credit_id: "second" },
    },
  ]);
  expect(reads).toBe(1);
});

test("a plan that says only how many resets it has offers one Use, which spends the next", async () => {
  const sent: unknown[] = [];
  setKernelFetch(async (_url, init) => {
    sent.push(JSON.parse(String(init?.body)));
    return Response.json({ outcome: "reset" });
  });
  const card = await show(plan({ resets: { available: 2, credits: [] } }));
  await click(card.querySelector("[aria-expanded]")!);
  const buttons = () => [...card.querySelectorAll("li button")];
  expect(card.querySelectorAll("li")).toHaveLength(1);
  await click(buttons()[0]);
  await click(buttons()[1]);
  expect(sent).toEqual([{}]);
});

test("a reading that is old or failed is read again from its card; a fresh one offers nothing to read", async () => {
  const stops = (card: Element) =>
    [...card.querySelectorAll("button")].filter(
      (button) => !button.hasAttribute("aria-expanded"),
    );
  let reads = 0;
  const read = async () => void reads++;
  expect(stops(await show(plan({}), read))).toHaveLength(0);

  const old = await show(plan({ updated_at: now - 11 * 60_000 }), read);
  await click(stops(old)[0]);
  expect(reads).toBe(1);

  const failed = await show(plan({ error: "Codex is not running" }), read);
  await click(stops(failed)[0]);
  expect(reads).toBe(2);
});
