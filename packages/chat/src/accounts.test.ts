import { afterEach, expect, test } from "bun:test";
import { accountReady, piLogin, signedOut } from "./accounts";
import type { HostAccounts, Login, PiAccount } from "./accounts";
import { setKernelFetch } from "./client";

afterEach(() => setKernelFetch());

const none: HostAccounts = {
  claude: {
    method: null,
    signed_in: false,
    email: null,
    plan: null,
    signing_in: false,
    error: null,
  },
  codex: {
    signed_in: false,
    method: null,
    email: null,
    plan: null,
    error: null,
  },
  pi: { providers: [] },
};

test("a harness is ready on a computer once one's own account is connected", () => {
  expect(accountReady(none, "claude-code")).toBe(false);
  expect(accountReady(none, "codex")).toBe(false);
  expect(accountReady(none, "pi")).toBe(false);
  const all: HostAccounts = {
    claude: { ...none.claude, method: "api_key" },
    codex: { ...none.codex, signed_in: true, method: "chatgpt" },
    pi: { providers: ["anthropic"] },
  };
  expect(accountReady(all, "claude-code")).toBe(true);
  expect(accountReady(all, "codex")).toBe(true);
  expect(accountReady(all, "pi")).toBe(true);
  expect(accountReady(undefined, "pi")).toBe(false);
  // Claude Code signed in with its own sign-in is ready too.
  const signedIn: HostAccounts = {
    ...none,
    claude: { ...none.claude, signed_in: true, method: "claude.ai" },
  };
  expect(accountReady(signedIn, "claude-code")).toBe(true);
});

test("a sign-in of pi's is started, read, answered and cancelled at its provider", async () => {
  const base = "http://192.0.2.10:4310/w/ws-a";
  const waiting: Login = {
    provider: "anthropic",
    state: "waiting",
    steps: [{ type: "auth_url", url: "https://example.test/authorize" }],
    prompt: { kind: "manual_code", message: "Paste the code" },
  };
  const calls: { method: string; path: string; body?: unknown }[] = [];
  setKernelFetch(async (url, init) => {
    const method = init?.method ?? "GET";
    calls.push({
      method,
      path: url.slice(`${base}/api`.length),
      ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}),
    });
    return Response.json({ login: method === "DELETE" ? null : waiting });
  });
  const login = piLogin("host/1", "anthropic", base);
  expect(await login.start()).toEqual(waiting);
  expect(await login.read()).toEqual(waiting);
  expect(await login.answer("c0de")).toEqual(waiting);
  expect(await login.cancel()).toBeNull();
  const path = "/hosts/host%2F1/accounts/pi/anthropic/login";
  expect(calls).toEqual([
    { method: "POST", path, body: {} },
    { method: "GET", path },
    { method: "POST", path: `${path}/answer`, body: { value: "c0de" } },
    { method: "DELETE", path },
  ]);
});

test("a session waits for the sign-in its last turn failed for, while it is gone", () => {
  const provider = (fields: Partial<PiAccount>): PiAccount => ({
    provider: "anthropic",
    name: "Anthropic",
    method: "oauth",
    status: "signed_out",
    subscription: true,
    ...fields,
  });
  const pi = (accounts: PiAccount[]): HostAccounts => ({
    ...none,
    pi: { providers: [], accounts },
  });
  const failed = {
    harness: "pi",
    last_error: "signed_out",
    last_error_provider: "openai",
  } as const;
  const openai = provider({ provider: "openai", name: "OpenAI" });
  // Of two providers signed out, the session's own.
  expect(signedOut(failed, pi([provider({}), openai]))?.target).toEqual({
    harness: "pi",
    provider: "openai",
  });
  // Signed in again, or no error of the kind: nothing to wait for.
  expect(
    signedOut(failed, pi([provider({}), { ...openai, status: "ready" }])),
  ).toBeUndefined();
  expect(
    signedOut({ ...failed, last_error: null }, pi([openai])),
  ).toBeUndefined();
  // A kernel that names no provider: the one signed out.
  expect(
    signedOut({ ...failed, last_error_provider: null }, pi([provider({})]))
      ?.target,
  ).toEqual({ harness: "pi", provider: "anthropic" });

  const claude = { harness: "claude-code", last_error: "signed_out" } as const;
  expect(signedOut(claude, none)?.target).toEqual({ harness: "claude-code" });
  expect(
    signedOut(claude, { ...none, claude: { ...none.claude, signed_in: true } }),
  ).toBeUndefined();
  expect(signedOut(claude, undefined)).toBeUndefined();
});
