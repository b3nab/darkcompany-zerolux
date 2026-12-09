import { expect, test } from "bun:test";

test("a hold key chosen before is the one kept after a restart", async () => {
  const kept = new Map([["zerolux-voice-hold", JSON.stringify("Ctrl+Alt+K")]]);
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value),
    },
  });
  try {
    const { holdKeys } = await import(
      // A module of its own, read after the saved choice is there.
      "./voice-keys.ts?restart" as "./voice-keys"
    );
    expect(holdKeys.current()).toBe("Ctrl+Alt+K");
  } finally {
    Reflect.deleteProperty(globalThis, "localStorage");
  }
});
