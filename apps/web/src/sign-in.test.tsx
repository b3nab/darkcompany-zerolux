import { afterAll, afterEach, expect, test } from "bun:test";
import { act } from "react";
import { Window } from "happy-dom";
import type { Login, SessionBlock } from "@zerolux/chat";

// `bun run test` uses --parallel: every file has its own globals and module registry.
// Bun 1.4.2 has no DOM environment flag. Install one before loading React DOM or Base UI.
const browser = new Window({ url: "https://fixture.example.test" });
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
  InputEvent: browser.InputEvent,
  FocusEvent: browser.FocusEvent,
  MutationObserver: browser.MutationObserver,
  ResizeObserver: browser.ResizeObserver,
  getComputedStyle: browser.getComputedStyle.bind(browser),
  requestAnimationFrame: browser.requestAnimationFrame.bind(browser),
  cancelAnimationFrame: browser.cancelAnimationFrame.bind(browser),
  IS_REACT_ACT_ENVIRONMENT: true,
};
const previous = new Map(
  Object.keys(globals).map((key) => [
    key,
    Object.getOwnPropertyDescriptor(globalThis, key),
  ]),
);
for (const [key, value] of Object.entries(globals))
  Object.defineProperty(globalThis, key, {
    configurable: true,
    writable: true,
    value,
  });

const { createRoot } = await import("react-dom/client");
const { setKernelFetch } = await import("@zerolux/chat");
const { SignIn } = await import("./SignIn");
const { SessionBlocks } = await import("./components/session-blocks");
let root: ReturnType<typeof createRoot> | undefined;

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
  setKernelFetch();
});
afterAll(async () => {
  await browser.happyDOM.abort();
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

async function render(node: React.ReactNode) {
  const container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(node));
  return container;
}
const click = (button: Element | null | undefined) =>
  act(async () => (button as HTMLButtonElement).click());
async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

/** A kernel with one provider of pi to sign in to: what it was asked, and the sign-in it tells. */
function kernel(waiting: Login | null = null) {
  const asked: string[] = [];
  let login = waiting;
  const told = (fields: Partial<Login>): Login => ({
    provider: "aspen",
    state: "waiting",
    steps: [],
    prompt: null,
    ...fields,
  });
  setKernelFetch(async (url, init) => {
    const path = new URL(url, "https://fixture.invalid").pathname;
    const method = init?.method ?? "GET";
    asked.push(`${method} ${path}${init?.body ? ` ${String(init.body)}` : ""}`);
    if (path.endsWith("/login/answer")) login = told({ state: "done" });
    else if (method === "POST")
      login = told({
        steps: [
          { type: "auth_url", url: "https://aspen.example.test/authorize" },
        ],
        prompt: { kind: "manual_code", message: "Code" },
      });
    else if (method === "DELETE") login = null;
    return Response.json({ login });
  });
  return { asked, told };
}
const LOGIN = "/api/hosts/h1/accounts/pi/aspen/login";
const signIn = () =>
  render(
    <SignIn
      hostId="h1"
      target={{ harness: "pi", provider: "aspen" }}
      name="Aspen"
    />,
  );
const dialog = () => document.querySelector('[role="dialog"]');

test("a sign-in starts on Sign in, sends what its prompt is answered, and closes once done", async () => {
  const { asked } = kernel();
  const page = await signIn();
  // Shown, it only reads whether one waits.
  expect(asked).toEqual([`GET ${LOGIN}`]);
  expect(dialog()).toBeNull();

  await click(page.querySelector("button"));
  expect(asked.at(-1)).toBe(`POST ${LOGIN} {}`);
  const field = dialog()!.querySelector("input")!;
  await type(field, "  fixture-code ");
  await act(async () =>
    field.form!.dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true }),
    ),
  );
  expect(asked).toContain(
    `POST ${LOGIN}/answer ${JSON.stringify({ value: "fixture-code" })}`,
  );
  expect(dialog()).toBeNull();
});

test("a sign-in already waiting is taken up, not started again; Cancel ends it", async () => {
  const waits: Login = {
    provider: "aspen",
    state: "waiting",
    steps: [
      {
        type: "device_code",
        user_code: "ASPN-1234",
        verification_uri: "https://aspen.example.test/device",
      },
    ],
    prompt: null,
  };
  const { asked } = kernel(waits);
  const page = await signIn();
  await click(page.querySelector("button"));
  expect(asked).toEqual([`GET ${LOGIN}`]);
  expect(dialog()!.textContent).toContain("ASPN-1234");

  const buttons = [...dialog()!.querySelectorAll("button")];
  await click(
    buttons.find((button) => button.closest('[data-slot="dialog-footer"]')),
  );
  expect(asked.at(-1)).toBe(`DELETE ${LOGIN}`);
  expect(dialog()).toBeNull();
});

test("an error shows its sentence; all the harness said stays closed until opened, and is what is copied", async () => {
  const details = "aspen refused\n    at fixture (aspen.js:1:1)";
  const blocks: SessionBlock[] = [
    {
      key: "1",
      time: null,
      kind: "error",
      message: "Aspen's sign-in ended",
      details,
    },
  ];
  const copied: string[] = [];
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: async (text: string) => void copied.push(text) },
  });
  const page = await render(<SessionBlocks blocks={blocks} />);
  expect(page.textContent).toContain("Aspen's sign-in ended");
  expect(page.textContent).not.toContain("aspen.js");

  await click(page.querySelector("[aria-expanded]"));
  expect(page.querySelector("pre")!.textContent).toBe(details);
  await click(
    page.querySelector("pre")!.parentElement!.querySelector("button"),
  );
  expect(copied).toEqual([details]);
});
