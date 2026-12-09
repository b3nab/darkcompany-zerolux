import { expect, test } from "bun:test";
import { HOLD_KEYS, holds, letGo, pressedKeys } from "./voice-keys";

const keys = (code: string, held: Partial<KeyboardEvent> = {}) => ({
  code,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  metaKey: false,
  ...held,
});

test("the hold key is its physical key with exactly its modifiers, whatever Option types", () => {
  expect(holds(HOLD_KEYS, keys("Space", { ctrlKey: true, altKey: true }))).toBe(
    true,
  );
  expect(holds(HOLD_KEYS, keys("Space", { ctrlKey: true }))).toBe(false);
  expect(
    holds(
      HOLD_KEYS,
      keys("Space", { ctrlKey: true, altKey: true, shiftKey: true }),
    ),
  ).toBe(false);
  expect(
    holds("Ctrl+Alt+K", keys("KeyK", { ctrlKey: true, altKey: true })),
  ).toBe(true);
});

test("letting go of the key or one of its modifiers ends the hold; other keys do not", () => {
  expect(letGo(HOLD_KEYS, { code: "Space" })).toBe(true);
  expect(letGo(HOLD_KEYS, { code: "AltRight" })).toBe(true);
  expect(letGo(HOLD_KEYS, { code: "ShiftLeft" })).toBe(false);
  expect(letGo(HOLD_KEYS, { code: "KeyA" })).toBe(false);
});

test("a new shortcut needs a modifier and a key, and is held as it was pressed", () => {
  expect(pressedKeys(keys("KeyK"))).toBeUndefined();
  expect(pressedKeys(keys("AltLeft", { altKey: true }))).toBeUndefined();
  const chosen = pressedKeys(keys("Digit5", { altKey: true, shiftKey: true }))!;
  expect(holds(chosen, keys("Digit5", { altKey: true, shiftKey: true }))).toBe(
    true,
  );
  expect(holds(chosen, keys("Digit5", { altKey: true }))).toBe(false);
});
