import { afterAll, afterEach, expect, test } from "bun:test";
import { act } from "react";
import { Window } from "happy-dom";

// A browser whose kernel is a fake: Characters with one character, given to one agent.
const browser = new Window({ url: "https://fixture.example.test" });
const globals = {
  window: browser,
  document: browser.document,
  navigator: browser.navigator,
  HTMLElement: browser.HTMLElement,
  Element: browser.Element,
  Node: browser.Node,
  getComputedStyle: browser.getComputedStyle.bind(browser),
  localStorage: browser.localStorage,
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
const { setKernelFetch, uiNotice } = await import("@zerolux/chat");
const { FacesProvider } = await import("./components/character");
const { ActorMark } = await import("./components/presence");
const { UiActors, uiComponents } = await import("./native-ui");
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

const sha256 = (seed: string) => seed.repeat(64).slice(0, 64);
const preview = (seed: string) => ({
  name: "preview.png",
  sha256: sha256(seed),
  size: 8,
  kind: "icon",
  url: `/api/extensions/assets/${sha256(seed)}`,
});
const dune = {
  id: "acme.dune",
  name: "Dune",
  description: "A meerkat",
  publisher: "acme",
  version: "0.0.1",
  license: "MIT",
  preview: preview("a"),
  installed: true,
};
const gyro = { ...dune, id: "acme.gyro", name: "Gyro", preview: preview("b") };

/** Characters as the fake kernel holds them, and the previews it was asked for. */
const kernel = {
  agents: { aspen: "acme.dune" } as Record<string, string>,
  read: [] as string[],
};

async function render(view: React.ReactNode) {
  kernel.agents = { aspen: "acme.dune" };
  kernel.read = [];
  setKernelFetch(async (url) => {
    const path = String(url).split("?")[0]!;
    if (path.endsWith("/actions"))
      return Response.json({
        actions: ["library", "offers", "choose", "remove"].map((name) => ({
          extension: "zerolux.characters",
          name,
        })),
      });
    if (path.endsWith("/zerolux.characters/library"))
      return Response.json({
        result: { characters: [dune], agents: kernel.agents },
      });
    if (path.endsWith("/zerolux.characters/offers"))
      return Response.json({
        result: { characters: [{ ...gyro, installed: false }], errors: [] },
      });
    if (path.includes("/api/extensions/assets/")) {
      kernel.read.push(path.split("/").pop()!);
      return new Response(new Uint8Array([137, 80, 78, 71]), {
        headers: { "content-type": "image/png" },
      });
    }
    return Response.json({ error: "none" }, { status: 404 });
  });
  const container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(<FacesProvider>{view}</FacesProvider>));
  await settle();
  return container;
}

/** The library is read, then each preview. */
async function settle() {
  for (let turn = 0; turn < 8; turn++)
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
}

const mark = (container: HTMLElement, at: number) =>
  container.querySelectorAll<HTMLElement>("[data-mark]")[at]!;

test("an agent with a character shows its face, one without its initials, and losing it its initials again", async () => {
  const container = await render(
    <>
      <span data-mark>
        <ActorMark kind="agent" name="aspen" id="aspen" />
      </span>
      <span data-mark>
        <ActorMark kind="agent" name="birch" id="birch" />
      </span>
      <span data-mark>
        <ActorMark kind="human" name="aspen" id="aspen" />
      </span>
    </>,
  );
  const face = mark(container, 0).querySelector("img");
  expect(face?.getAttribute("src")).toStartWith("blob:");
  expect(kernel.read).toEqual([sha256("a")]);
  expect(mark(container, 0).textContent).toBe("");
  // Without a character, and for a person even under an agent's id, the initials.
  for (const at of [1, 2]) {
    expect(mark(container, at).querySelector("img")).toBeNull();
    expect(mark(container, at).textContent).not.toBe("");
  }
  // Its character taken away, Characters says so, and the initials are back.
  kernel.agents = {};
  await act(async () =>
    uiNotice({
      type: "extension.event",
      event: "zerolux.characters/changed",
    }),
  );
  await settle();
  expect(mark(container, 0).querySelector("img")).toBeNull();
  expect(mark(container, 0).textContent).not.toBe("");
});

test("an extension's view shows a character by its package, installed or offered, and an agent's face", async () => {
  const { Character } = uiComponents;
  const container = await render(
    <UiActors.Provider
      value={
        [
          { id: "aspen", name: "aspen", kind: "agent" },
          { id: "birch", name: "birch", kind: "agent" },
        ] as never
      }
    >
      <span data-mark>
        <Character character="acme.dune" size={96} />
      </span>
      <span data-mark>
        <Character character="acme.gyro" size={96} />
      </span>
      <span data-mark>
        <Character actorId="aspen" size={48} />
      </span>
      <span data-mark>
        <Character actorId="birch" size={48} />
      </span>
    </UiActors.Provider>,
  );
  for (const at of [0, 1, 2]) {
    const face = mark(container, at).querySelector("img");
    expect(face?.getAttribute("src")).toStartWith("blob:");
  }
  expect(mark(container, 0).querySelector("img")?.style.width).toBe("96px");
  // The offered one is drawn from its index's card; one already read is drawn from memory.
  expect(kernel.read).toContain(sha256("b"));
  // An agent without one: its mark with its initials.
  expect(mark(container, 3).querySelector("img")).toBeNull();
  expect(mark(container, 3).textContent).not.toBe("");
});
