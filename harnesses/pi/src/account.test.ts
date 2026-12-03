import { expect, test } from "bun:test";
import { accountStatus, signIn } from "./account.ts";
import type { Accounts, LoginRecord } from "./account.ts";

type Login = Parameters<Accounts["login"]>;

/** pi's runtime as far as an account goes: two stored credentials, one no longer renewed. */
function runtime(login: (...args: Login) => Promise<unknown>) {
  const methods: string[] = [];
  const models = {
    listCredentials: async () => [
      { providerId: "kept", type: "oauth" },
      { providerId: "expired", type: "oauth" },
      { providerId: "keyed", type: "api_key" },
    ],
    getProvider: (id: string) =>
      id === "unknown"
        ? undefined
        : { id, name: id.toUpperCase(), auth: { oauth: {} } },
    getAuth: async (id: string) => {
      if (id === "expired") throw new Error("refused\n  at stack");
      return id === "keyed" ? undefined : { auth: {} };
    },
    isUsingSubscription: (id: string) => id === "kept",
    login: (...args: Login) => {
      methods.push(args[1]);
      return login(...args);
    },
  } as unknown as Accounts;
  return { models, methods };
}

test("each stored credential reads as pi resolves it: ready, to sign in again, or missing", async () => {
  const { models } = runtime(async () => undefined);
  expect(await accountStatus(models)).toEqual([
    {
      provider: "kept",
      name: "KEPT",
      method: "oauth",
      status: "ready",
      subscription: true,
    },
    {
      provider: "expired",
      name: "EXPIRED",
      method: "oauth",
      status: "signed_out",
      subscription: false,
    },
    {
      provider: "keyed",
      name: "KEYED",
      method: "api_key",
      status: "missing",
      subscription: false,
    },
  ]);
});

test("a sign-in tells each step, asks, takes the answer and ends done with the stored method", async () => {
  const code = crypto.randomUUID();
  let entered = "";
  const { models, methods } = runtime(
    async (_provider, _method, interaction) => {
      interaction.notify({ type: "auth_url", url: "http://127.0.0.1/a" });
      interaction.notify({
        type: "device_code",
        userCode: "AB-12",
        verificationUri: "http://127.0.0.1/d",
        expiresInSeconds: 600,
      });
      entered = await interaction.prompt({
        type: "manual_code",
        message: "m",
        placeholder: "p",
      });
    },
  );
  const said: LoginRecord[] = [];
  await signIn(
    models,
    "keyed",
    (record) => said.push(record),
    async () => ({ value: code }),
  );
  expect(entered).toBe(code);
  expect(methods).toEqual(["api_key"]);
  expect(said.map((record) => record.type)).toEqual([
    "step",
    "step",
    "prompt",
    "done",
  ]);
  expect(said[1]).toEqual({
    type: "step",
    step: {
      type: "device_code",
      user_code: "AB-12",
      verification_uri: "http://127.0.0.1/d",
      expires_in_seconds: 600,
    },
  });
  expect(said[2]).toEqual({
    type: "prompt",
    prompt: { kind: "manual_code", message: "m", placeholder: "p" },
  });
});

test("a cancelled, refused or unknown sign-in ends failed and nothing is said after it", async () => {
  let aborted = false;
  const waiting = runtime(async (_provider, _method, interaction) => {
    interaction.signal?.addEventListener("abort", () => (aborted = true));
    await interaction.prompt({ type: "text", message: "m" });
  });
  const cancelled: LoginRecord[] = [];
  await signIn(
    waiting.models,
    "kept",
    (record) => cancelled.push(record),
    async () => ({ cancel: true }),
  );
  expect(aborted).toBe(true);
  expect(cancelled.map((record) => record.type)).toEqual(["prompt", "failed"]);

  const refused: LoginRecord[] = [];
  await signIn(
    runtime(async () => {
      throw new Error("first line\nsecond line");
    }).models,
    "kept",
    (record) => refused.push(record),
    async () => ({}),
  );
  expect(refused).toHaveLength(1);
  expect(refused[0]!.type).toBe("failed");
  // A provider's whole answer stays out of the status.
  expect(JSON.stringify(refused[0])).not.toContain("second line");

  const unknown: LoginRecord[] = [];
  const none = runtime(async () => undefined);
  await signIn(
    none.models,
    "unknown",
    (record) => unknown.push(record),
    async () => ({}),
  );
  expect(unknown.map((record) => record.type)).toEqual(["failed"]);
  expect(none.methods).toEqual([]);
});

test("a step resolved elsewhere stops waiting for its answer", async () => {
  const { models } = runtime(async (_provider, _method, interaction) => {
    const step = new AbortController();
    const asked = interaction.prompt({
      type: "manual_code",
      message: "m",
      signal: step.signal,
    });
    step.abort();
    await asked.catch(() => undefined);
  });
  const said: LoginRecord[] = [];
  await signIn(
    models,
    "kept",
    (record) => said.push(record),
    () => new Promise(() => {}),
  );
  expect(said.map((record) => record.type)).toEqual(["prompt", "done"]);
});
