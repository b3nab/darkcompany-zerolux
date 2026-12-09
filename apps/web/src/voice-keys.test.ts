import { expect, test } from "bun:test";
import { defaultHoldKeys, holds, letGo, pressedKeys } from "./voice-keys";

const keys = (
  code: string,
  held: Partial<KeyboardEvent> = {},
  altGraph = false,
) => ({
  code,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  metaKey: false,
  getModifierState: (key: string) => key === "AltGraph" && altGraph,
  ...held,
});
const MAC = defaultHoldKeys(true);
const PC = defaultHoldKeys(false);

test("each system's default is a key it leaves free: Option Shift Space on a Mac, Ctrl Shift Space elsewhere", () => {
  expect(
    holds(MAC, keys("Space", { altKey: true, shiftKey: true }), true),
  ).toBe(true);
  expect(holds(MAC, keys("Space", { ctrlKey: true, altKey: true }), true)).toBe(
    false,
  );
  expect(
    holds(PC, keys("Space", { ctrlKey: true, shiftKey: true }), false),
  ).toBe(true);
  expect(holds(PC, keys("Space", { ctrlKey: true, altKey: true }), false)).toBe(
    false,
  );
});

test("off a Mac, AltGr Space is never the hold key, whatever was chosen", () => {
  const altGr = keys("Space", { ctrlKey: true, altKey: true }, true);
  expect(holds("Ctrl+Alt+Space", altGr, false)).toBe(false);
  expect(
    holds(
      "Ctrl+Alt+Space",
      keys("Space", { ctrlKey: true, altKey: true }),
      false,
    ),
  ).toBe(true);
});

test("the hold key is its physical key with exactly its modifiers, whatever Option types", () => {
  expect(
    holds(
      MAC,
      keys("Space", { altKey: true, shiftKey: true, ctrlKey: true }),
      true,
    ),
  ).toBe(false);
  expect(
    holds("Ctrl+Alt+K", keys("KeyK", { ctrlKey: true, altKey: true }), true),
  ).toBe(true);
});

test("letting go of the key or one of its modifiers ends the hold; other keys do not", () => {
  expect(letGo(MAC, { code: "Space" }, true)).toBe(true);
  expect(letGo(MAC, { code: "AltRight" }, true)).toBe(true);
  expect(letGo(MAC, { code: "ShiftLeft" }, true)).toBe(true);
  expect(letGo(MAC, { code: "ControlLeft" }, true)).toBe(false);
  expect(letGo(MAC, { code: "KeyA" }, true)).toBe(false);
});

test("a new shortcut needs a modifier and a key, and is held as it was pressed", () => {
  expect(pressedKeys(keys("KeyK"), true)).toBeUndefined();
  expect(pressedKeys(keys("AltLeft", { altKey: true }), true)).toBeUndefined();
  for (const mac of [true, false]) {
    const chosen = pressedKeys(
      keys("Digit5", { ctrlKey: true, shiftKey: true }),
      mac,
    )!;
    expect(
      holds(chosen, keys("Digit5", { ctrlKey: true, shiftKey: true }), mac),
    ).toBe(true);
    expect(holds(chosen, keys("Digit5", { ctrlKey: true }), mac)).toBe(false);
  }
});
