import { afterAll, afterEach, expect, test } from "bun:test";
import { act } from "react";
import { Window } from "happy-dom";
import type { HostNetwork } from "@zerolux/chat";

// `bun run test` uses --parallel: every file has its own globals and module registry.
const browser = new Window({ url: "https://fixture.example.test" });
const globals = {
  window: browser,
  document: browser.document,
  navigator: browser.navigator,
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
const { networkNotice, setKernelFetch, useHostNetwork } =
  await import("@zerolux/chat");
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

const reached: HostNetwork = {
  access: true,
  interfaces: [{ name: "en0", addresses: ["192.0.2.10"] }],
  name: "aspen.local",
  port: 4310,
  public_origin: null,
  public_livekit_url: null,
  changeable: true,
};

type Call = { method: string; path: string; body?: unknown };
/** A kernel that notes each call and answers it as `answer` says. */
function kernel(base: string, answer: (call: Call) => unknown) {
  const calls: Call[] = [];
  setKernelFetch(async (url, init) => {
    const call = {
      method: init?.method ?? "GET",
      path: url.slice(`${base}/api`.length),
      ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}),
    };
    calls.push(call);
    return Response.json(await answer(call));
  });
  return calls;
}

/** Two screens showing the same computer's network: what each has now. */
async function shown(base: string, hostId: string | undefined) {
  const seen: ReturnType<typeof useHostNetwork>[] = [];
  function Screen({ at }: { at: number }) {
    seen[at] = useHostNetwork(hostId, base);
    return null;
  }
  root = createRoot(document.createElement("div"));
  await act(async () =>
    root!.render(
      <>
        <Screen at={0} />
        <Screen at={1} />
      </>,
    ),
  );
  return seen;
}

test("a computer's network is read once for every screen, and again when the kernel says it changed", async () => {
  const base = "http://192.0.2.10:4310/w/read";
  let now = reached;
  const calls = kernel(base, () => now);
  const seen = await shown(base, "h1");
  expect(seen[0]!.network).toEqual(reached);
  expect(seen[1]!.network).toEqual(reached);
  expect(calls).toEqual([{ method: "GET", path: "/hosts/h1/network" }]);

  now = { ...reached, name: null };
  await act(async () => networkNotice(base));
  expect(seen[0]!.network?.name).toBeNull();
  expect(seen[1]!.network?.name).toBeNull();
  expect(calls).toHaveLength(2);
});

test("a change shows its answer on every screen without reading the kernel again", async () => {
  const base = "http://192.0.2.10:4310/w/change";
  const calls = kernel(base, (call) =>
    call.method === "PUT" ? { ...reached, access: false } : reached,
  );
  const seen = await shown(base, "h1");
  let answered: HostNetwork | undefined;
  await act(async () => {
    answered = await seen[0]!.change({ access: false });
  });
  expect(answered?.access).toBe(false);
  expect(seen[0]!.network?.access).toBe(false);
  expect(seen[1]!.network?.access).toBe(false);
  // The kernel may be out of reach after it: the answer stands, nothing is read again.
  expect(calls).toEqual([
    { method: "GET", path: "/hosts/h1/network" },
    { method: "PUT", path: "/hosts/h1/network", body: { access: false } },
  ]);
});

test("a refused change says why and keeps the network as it was read", async () => {
  const base = "http://192.0.2.10:4310/w/refused";
  setKernelFetch(async (_url, init) =>
    init?.method === "PUT"
      ? Response.json({ error: "refused" }, { status: 409 })
      : Response.json(reached),
  );
  const seen = await shown(base, "h1");
  let refused = false;
  await act(async () => {
    await seen[0]!.change({ access: false }).catch(() => (refused = true));
  });
  expect(refused).toBe(true);
  expect(seen[0]!.network).toEqual(reached);
});

test("nothing is read for no computer", async () => {
  const base = "http://192.0.2.10:4310/w/none";
  const calls = kernel(base, () => reached);
  const seen = await shown(base, undefined);
  expect(seen[0]!.network).toBeUndefined();
  expect(calls).toHaveLength(0);
});
