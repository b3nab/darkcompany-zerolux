import { afterAll, afterEach, expect, test } from "bun:test";
import { act } from "react";
import { Window } from "happy-dom";
import type { HostAccounts, Login, LoginTarget } from "@zerolux/chat";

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
const { accountsNotice, setKernelFetch, useLogin } =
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

const KERNEL = "http://192.0.2.10:4310";
const accounts = (signedIn: "claude" | "codex" | null): HostAccounts => ({
  claude: {
    method: null,
    signed_in: signedIn === "claude",
    email: null,
    plan: null,
    signing_in: false,
    error: null,
  },
  codex: {
    signed_in: signedIn === "codex",
    method: null,
    email: null,
    plan: null,
    error: null,
  },
  pi: { providers: [] },
});

type Call = { method: string; path: string; body?: unknown };
/** A kernel that notes each call and answers it as `answer` says. */
function kernel(answer: (call: Call) => unknown) {
  const calls: Call[] = [];
  setKernelFetch(async (url, init) => {
    const call = {
      method: init?.method ?? "GET",
      path: url.slice(`${KERNEL}/api/hosts/h1/accounts`.length),
      ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}),
    };
    calls.push(call);
    return Response.json(await answer(call));
  });
  return calls;
}

/** The hook, mounted: what it gives now. */
async function follow(target: LoginTarget) {
  const seen: { now?: ReturnType<typeof useLogin> } = {};
  function Probe() {
    seen.now = useLogin("h1", target, KERNEL);
    return null;
  }
  root = createRoot(document.createElement("div"));
  await act(async () => root!.render(<Probe />));
  return () => seen.now!;
}

const waiting: Login = {
  provider: "anthropic",
  state: "waiting",
  steps: [{ type: "auth_url", url: "https://example.test/authorize" }],
  prompt: { kind: "manual_code", message: "Paste the code" },
};

test("a sign-in of pi's is followed as the kernel tells it, at every change", async () => {
  let told: Login | null = null;
  const calls = kernel((call) => {
    if (call.method === "POST" && call.path.endsWith("/login")) told = waiting;
    if (call.path.endsWith("/answer"))
      told = { ...waiting, state: "done", prompt: null };
    if (call.method === "DELETE") told = null;
    return { login: told };
  });
  const login = await follow({ harness: "pi", provider: "anthropic" });
  expect(login().login).toBeUndefined();

  await act(async () => login().start());
  expect(login().login).toEqual(waiting);

  // The kernel says the sign-in moved on, from another client: it is read again.
  told = { ...waiting, prompt: null };
  await act(async () => accountsNotice());
  expect(login().login?.prompt).toBeNull();

  await act(async () => login().answer("c0de"));
  expect(login().login?.state).toBe("done");
  expect(calls.at(-1)).toEqual({
    method: "POST",
    path: "/pi/anthropic/login/answer",
    body: { value: "c0de" },
  });

  await act(async () => login().cancel());
  expect(login().login).toBeUndefined();
});

test("an older read of pi's sign-in never replaces what a later call was told", async () => {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  kernel(async (call) => {
    if (call.method === "POST") return { login: waiting };
    // The first read answers last, with the sign-in that ended before.
    await held;
    return { login: { ...waiting, state: "failed", error: "Cancelled" } };
  });
  const login = await follow({ harness: "pi", provider: "anthropic" });
  await act(async () => login().start());
  await act(async () => release());
  expect(login().login).toEqual(waiting);
});

test("what waits is known once read, and a new sign-in takes the place of one that ended", async () => {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  kernel(async (call) => {
    if (call.method === "GET")
      return { login: { ...waiting, state: "done", prompt: null } };
    await held;
    return { login: waiting };
  });
  const login = await follow({ harness: "pi", provider: "anthropic" });
  expect(login().ready).toBe(true);
  expect(login().login?.state).toBe("done");

  // While the new one starts, the ended one no longer shows as the sign-in.
  let started: Promise<unknown> = Promise.resolve();
  await act(async () => {
    started = login().start();
  });
  expect(login().login).toBeUndefined();
  await act(async () => {
    release();
    await started;
  });
  expect(login().login).toEqual(waiting);
});

test("a refused call says why and keeps the sign-in as it was", async () => {
  kernel((call) => {
    if (call.path.endsWith("/answer")) throw new Error("refused");
    return { login: waiting };
  });
  const login = await follow({ harness: "pi", provider: "anthropic" });
  await act(async () => login().start());
  await act(async () => login().answer("c0de"));
  expect(login().error).not.toBe("");
  expect(login().login).toEqual(waiting);
});

test("Claude Code's page and code take the same shape, done when its account is signed in", async () => {
  let signedIn = false;
  const calls = kernel((call) =>
    call.path === "/claude-code/login"
      ? { url: "https://example.test/claude" }
      : call.path === "/claude-code/login/code"
        ? {}
        : { accounts: accounts(signedIn ? "claude" : null) },
  );
  const login = await follow({ harness: "claude-code" });
  // Nothing of Claude Code's is read first.
  expect(login().ready).toBe(true);
  await act(async () => login().start());
  expect(login().login).toMatchObject({
    state: "waiting",
    steps: [{ type: "auth_url", url: "https://example.test/claude" }],
    prompt: { kind: "manual_code" },
  });
  expect(calls).toContainEqual({
    method: "POST",
    path: "/claude-code/login",
    body: { browser: false },
  });

  await act(async () => login().answer("c0de"));
  expect(calls).toContainEqual({
    method: "POST",
    path: "/claude-code/login/code",
    body: { code: "c0de" },
  });
  expect(login().login?.state).toBe("waiting");

  // The kernel says Claude Code signed in.
  signedIn = true;
  await act(async () => accountsNotice());
  expect(login().login).toMatchObject({ state: "done", prompt: null });
});

test("Codex's code for another device takes the same shape, done when its account is signed in", async () => {
  let signedIn = false;
  kernel((call) =>
    call.method === "POST"
      ? {
          verification_url: "https://example.test/device",
          user_code: "ABCD-1234",
        }
      : { accounts: accounts(signedIn ? "codex" : null) },
  );
  const login = await follow({ harness: "codex" });
  await act(async () => login().start());
  expect(login().login).toMatchObject({
    state: "waiting",
    steps: [
      {
        type: "device_code",
        user_code: "ABCD-1234",
        verification_uri: "https://example.test/device",
      },
    ],
    prompt: null,
  });
  signedIn = true;
  await act(async () => accountsNotice());
  expect(login().login?.state).toBe("done");
});
