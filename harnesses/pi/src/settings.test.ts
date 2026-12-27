import { expect, test } from "bun:test";
import type { Model } from "@earendil-works/pi-ai";
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai/compat";
import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { PiSettings } from "./settings.ts";

function fixture() {
  const models = [
    {
      id: "native-choice",
      name: "Native choice",
      provider: "provider-one",
      reasoning: true,
    },
    {
      id: "native-choice",
      name: "Other provider",
      provider: "provider-two",
      reasoning: false,
    },
  ] as Model<"openai-responses">[];
  let model = models[0]!;
  let effort = getSupportedThinkingLevels(model)[1]!;
  let authenticated = true;
  const calls: unknown[] = [];
  const pi = {
    getThinkingLevel: () => effort,
    setModel: async (next: typeof model) => {
      calls.push(["model", next]);
      if (!authenticated) return false;
      model = next;
      effort = getSupportedThinkingLevels(next)[0]!;
      return true;
    },
    setThinkingLevel: (next: typeof effort) => {
      calls.push(["effort", next]);
      effort = next;
    },
  } satisfies Pick<
    ExtensionAPI,
    "getThinkingLevel" | "setModel" | "setThinkingLevel"
  >;
  const registry = { getAvailable: () => models, refresh: async () => {} };
  const ctx = {
    get model() {
      return model;
    },
    modelRegistry: registry,
  } as unknown as Pick<ExtensionContext, "model" | "modelRegistry">;
  return {
    settings: new PiSettings(pi, ctx),
    models,
    registry,
    calls,
    unavailable: () => {
      authenticated = false;
    },
  };
}

test("pi reports the native model, effort and provider-specific choices without credentials", async () => {
  const f = fixture();
  Object.assign(f.models[0]!, { headers: { authorization: "fixture-secret" } });
  const snapshot = await f.settings.read();
  expect(snapshot.values).toEqual({
    model: "provider-one/native-choice",
    effort: getSupportedThinkingLevels(f.models[0]!)[1]!,
  });
  expect(snapshot.models.map((m) => m.value)).toEqual([
    "provider-one/native-choice",
    "provider-two/native-choice",
  ]);
  expect(snapshot.models[0]!.efforts).toEqual(
    getSupportedThinkingLevels(f.models[0]!),
  );
  expect(snapshot.models[1]!.efforts).toEqual(
    getSupportedThinkingLevels(f.models[1]!),
  );
  expect(JSON.stringify(snapshot)).not.toContain("fixture-secret");
  expect(f.calls).toEqual([]);
});

test("pi applies native changes to the same running session and returns the resulting state", async () => {
  const f = fixture();
  const level = getSupportedThinkingLevels(f.models[1]!)[0]!;
  const after = await f.settings.apply({
    model: "provider-two/native-choice",
    effort: level,
  });
  expect(after.values).toEqual({
    model: "provider-two/native-choice",
    effort: level,
  });
  expect(f.calls).toEqual([
    ["model", f.models[1]],
    ["effort", level],
  ]);
});

test("pi validates the complete change before changing anything and supports a read-only preflight", async () => {
  const f = fixture();
  await expect(
    f.settings.apply({
      model: "provider-two/native-choice",
      effort: "not-advertised",
    }),
  ).rejects.toThrow();
  await expect(f.settings.apply({ model: "missing" })).rejects.toThrow();
  await expect(f.settings.apply({ permission_mode: "auto" })).rejects.toThrow();
  await expect(f.settings.apply({ model: "" })).rejects.toThrow();
  await f.settings.apply({ model: "provider-two/native-choice" }, true);
  expect(f.calls).toEqual([]);
});

test("pi rejects a native refusal without pretending the effort or model changed", async () => {
  const f = fixture();
  const before = f.settings.values();
  f.unavailable();
  await expect(
    f.settings.apply({ model: "provider-two/native-choice" }),
  ).rejects.toThrow();
  expect(f.settings.values()).toEqual(before);
  expect(f.calls).toHaveLength(1);
});

test("pi selects a refreshed native choice and changes effort without rewriting the model", async () => {
  const f = fixture();
  f.models.push({ ...f.models[0]!, id: "added-by-provider" });
  expect((await f.settings.read()).models.at(-1)!.value).toBe(
    "provider-one/added-by-provider",
  );
  const selected = await f.settings.apply({
    model: "provider-one/added-by-provider",
  });
  expect(selected.values.model).toBe("provider-one/added-by-provider");
  expect(f.settings.values().model).toBe(selected.values.model);
  const effort = getSupportedThinkingLevels(f.models[0]!).at(-1)!;
  await f.settings.apply({ effort });
  expect(f.calls).toEqual([
    ["model", f.models.at(-1)],
    ["effort", effort],
  ]);
});

test("a model that came since pi started is offered and chosen in the session that was open, and a catalog that cannot be read again leaves the one there is", async () => {
  const f = fixture();
  const asked: (boolean | undefined)[] = [];
  let fails = false;
  Object.assign(f.registry, {
    // As pi's: what the computer keeps comes into its list only when it is read again.
    refresh: async ({ allowNetwork }: { allowNetwork?: boolean }) => {
      asked.push(allowNetwork);
      if (fails) throw new Error("unreadable");
      if (!f.models.some((model) => model.id === "came-later"))
        f.models.push({ ...f.models[0]!, id: "came-later" });
    },
  });
  const later = "provider-one/came-later";
  expect((await f.settings.apply({ model: later })).values.model).toBe(later);
  expect(f.settings.values().model).toBe(later);
  fails = true;
  const offered = async () =>
    (await f.settings.read()).models.map((model) => model.value);
  expect(await offered()).toContain(later);
  expect(await offered()).toHaveLength(3);
  // Its services are not asked at every reading.
  expect(asked.filter(Boolean)).toHaveLength(1);
  // Nor by a pi asked to stay off the network, which still reads what the computer keeps.
  const offline = fixture();
  const read: (boolean | undefined)[] = [];
  Object.assign(offline.registry, {
    refresh: async (how: { allowNetwork?: boolean }) =>
      void read.push(how.allowNetwork),
  });
  const before = process.env.PI_OFFLINE;
  process.env.PI_OFFLINE = "1";
  try {
    await offline.settings.read();
  } finally {
    if (before === undefined) delete process.env.PI_OFFLINE;
    else process.env.PI_OFFLINE = before;
  }
  expect(read).toEqual([false]);
});
