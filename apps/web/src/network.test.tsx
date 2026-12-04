import { afterAll, afterEach, expect, test } from "bun:test";
import { act } from "react";
import { Window } from "happy-dom";
import type { HostNetwork, NetworkChange } from "@zerolux/chat";
import type { useAuthentication } from "./AuthGate";

type Authentication = NonNullable<ReturnType<typeof useAuthentication>>;

// `bun run test` uses --parallel: every file has its own globals and module registry.
const browser = new Window({ url: "http://192.0.2.10:4310/settings" });
const globals = {
  window: browser,
  document: browser.document,
  navigator: browser.navigator,
  location: browser.location,
  Node: browser.Node,
  NodeFilter: browser.NodeFilter,
  Element: browser.Element,
  HTMLElement: browser.HTMLElement,
  HTMLInputElement: browser.HTMLInputElement,
  HTMLButtonElement: browser.HTMLButtonElement,
  HTMLIFrameElement: browser.HTMLIFrameElement,
  SVGElement: browser.SVGElement,
  ShadowRoot: browser.ShadowRoot,
  Document: browser.Document,
  DocumentFragment: browser.DocumentFragment,
  Event: browser.Event,
  MouseEvent: browser.MouseEvent,
  KeyboardEvent: browser.KeyboardEvent,
  PointerEvent: browser.PointerEvent,
  FocusEvent: browser.FocusEvent,
  MutationObserver: browser.MutationObserver,
  ResizeObserver: browser.ResizeObserver,
  getComputedStyle: browser.getComputedStyle.bind(browser),
  matchMedia: browser.matchMedia.bind(browser),
  requestAnimationFrame: browser.requestAnimationFrame.bind(browser),
  cancelAnimationFrame: browser.cancelAnimationFrame.bind(browser),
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
const { deviceName } = await import("@zerolux/chat");
const { AuthenticationContext } = await import("./AuthGate");
const { NetworkCard } = await import("./Network");
let root: ReturnType<typeof createRoot> | undefined;

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
});
afterAll(async () => {
  await browser.happyDOM.abort();
  for (const [key, descriptor] of previous)
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
});

const open: HostNetwork = {
  access: true,
  interfaces: [{ name: "en0", addresses: ["192.0.2.10"] }],
  name: "aspen.local",
  port: 4310,
  public_origin: null,
  public_livekit_url: null,
  changeable: true,
};
const phone = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) Safari";
// Signed in on three devices: this one, a phone on the network, a browser on the computer itself.
const signedIn = {
  account: {
    devices: async () => ({
      current: "this",
      devices: [
        { id: "this", ipAddress: "192.0.2.30", userAgent: "fixture" },
        { id: "phone", ipAddress: "192.0.2.20", userAgent: phone },
        { id: "local", ipAddress: "127.0.0.1", userAgent: "fixture local" },
      ],
    }),
  },
} as unknown as Authentication;

/** The card on a network, with what it then asks to change. */
async function card(network: HostNetwork, mine = true) {
  const asked: NetworkChange[] = [];
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root!.render(
      <AuthenticationContext.Provider value={signedIn}>
        <NetworkCard
          network={network}
          change={async (change) => {
            asked.push(change);
            return { ...network, ...change };
          }}
          mine={mine}
          busy={false}
          perform={async (operation) => {
            await operation();
            return true;
          }}
        />
      </AuthenticationContext.Provider>,
    ),
  );
  return asked;
}
const click = (control: Element | null | undefined) =>
  act(async () => (control as HTMLElement).click());
const toggle = () => document.querySelector('[role="switch"]');
// What starts the kernel again is closed until asked for.
const advanced = () => click(document.querySelector("button[aria-controls]"));

test("network access opens at once, and closes only once confirmed, naming what reaches the kernel through it", async () => {
  const closed = await card({ ...open, access: false });
  await click(toggle());
  expect(closed).toEqual([{ access: true }]);
  await act(async () => root?.unmount());
  document.body.replaceChildren();

  const asked = await card(open);
  await click(toggle());
  expect(asked).toEqual([]);
  // This page came in by the network's address, as the phone did; the browser on the
  // computer itself stays.
  const question = document.querySelector('[role="dialog"]')!;
  expect(question.textContent).toContain(deviceName(phone));
  expect(question.textContent).not.toContain(deviceName("fixture local"));
  await click(
    question.querySelector('[data-slot="dialog-footer"] button:last-child'),
  );
  expect(asked).toEqual([{ access: false }]);
});

test("its port and public addresses are applied together, a cleared one taken away", async () => {
  const asked = await card({
    ...open,
    public_origin: "https://aspen.example",
  });
  const set = async (id: string, value: string) => {
    const field = document.getElementById(id) as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(field, value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const apply = () =>
    document.querySelector<HTMLButtonElement>('form button[type="submit"]')!;
  await advanced();
  expect(apply().disabled).toBe(true);
  await set("network-port", "4400");
  await set("network-public_origin", "");
  expect(apply().disabled).toBe(false);
  await act(async () =>
    apply().form!.dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true }),
    ),
  );
  expect(asked).toEqual([
    { port: 4400, public_origin: null, public_livekit_url: null },
  ]);
});

test("where nothing keeps the kernel's network, or on another's computer, it is only shown", async () => {
  for (const [network, mine] of [
    [{ ...open, changeable: false }, true],
    [open, false],
  ] as const) {
    await card(network, mine);
    await advanced();
    expect((toggle() as HTMLButtonElement).hasAttribute("data-disabled")).toBe(
      true,
    );
    expect(
      document.querySelector<HTMLInputElement>("form input")!.readOnly,
    ).toBe(true);
    expect(document.querySelector('form button[type="submit"]')).toBeNull();
    expect(document.body.textContent).toContain("192.0.2.10");
    await act(async () => root?.unmount());
    document.body.replaceChildren();
  }
});
