import { keyLabel } from "./app-menu";
import { macKeys } from "./desktop";
import { stored } from "./stored";

/**
 * The key held to talk to the voice line, as the menu writes shortcuts: Control, Option and
 * Space, free in the browser and in the desktop app (Option Space, double Option and Fn are
 * other apps' own).
 */
export const HOLD_KEYS = "Ctrl+Alt+Space";
export const holdKeys = stored<string>(
  "zerolux-voice-hold",
  HOLD_KEYS,
  (value): value is string => typeof value === "string" && !!keyOf(value),
);

type Keys = Pick<
  KeyboardEvent,
  "code" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey"
>;

const MODIFIERS: Record<string, string> = {
  ControlLeft: "Ctrl",
  ControlRight: "Ctrl",
  AltLeft: "Alt",
  AltRight: "Alt",
  ShiftLeft: "Shift",
  ShiftRight: "Shift",
  MetaLeft: "Meta",
  MetaRight: "Meta",
};

/** The key of a shortcut, after its modifiers: `Space`, `A`, `1`, `F5`. */
const keyOf = (keys: string) => keys.split("+").at(-1) ?? "";

/** A physical key as a shortcut names it: the same whatever Option makes it type. */
const named = (code: string) =>
  code.startsWith("Key")
    ? code.slice(3)
    : code.startsWith("Digit")
      ? code.slice(5)
      : code;

/** The modifiers a shortcut holds, as an event says them. */
function held(keys: string) {
  const parts = keys.split("+").slice(0, -1);
  const command = parts.includes("CmdOrCtrl");
  const mac = macKeys();
  return {
    ctrlKey: parts.includes("Ctrl") || (command && !mac),
    altKey: parts.includes("Alt"),
    shiftKey: parts.includes("Shift"),
    metaKey: command && mac,
  };
}

/** Whether these keys, pressed, are the shortcut. */
export function holds(keys: string, event: Keys) {
  const want = held(keys);
  return (
    named(event.code) === keyOf(keys) &&
    event.ctrlKey === want.ctrlKey &&
    event.altKey === want.altKey &&
    event.shiftKey === want.shiftKey &&
    event.metaKey === want.metaKey
  );
}

/** Whether a key let go ends the shortcut held: its key, or one of its modifiers. */
export function letGo(keys: string, event: Pick<KeyboardEvent, "code">) {
  const modifier = MODIFIERS[event.code];
  if (!modifier) return named(event.code) === keyOf(keys);
  const want = held(keys);
  return modifier === "Ctrl"
    ? want.ctrlKey
    : modifier === "Alt"
      ? want.altKey
      : modifier === "Shift"
        ? want.shiftKey
        : want.metaKey;
}

/**
 * The shortcut pressed, to be kept: at least one modifier and one other key. None while only
 * modifiers are down.
 */
export function pressedKeys(event: Keys) {
  if (MODIFIERS[event.code]) return undefined;
  const mac = macKeys();
  const parts = [
    event.ctrlKey && (mac ? "Ctrl" : "CmdOrCtrl"),
    event.altKey && "Alt",
    event.shiftKey && "Shift",
    event.metaKey && mac && "CmdOrCtrl",
  ].filter((part): part is string => !!part);
  return parts.length ? [...parts, named(event.code)].join("+") : undefined;
}

/** A hold shortcut as this system writes it: `⌃⌥Space` on a Mac. */
export const holdLabel = (keys: string) =>
  keyLabel(keys).replace(keyOf(keys).toUpperCase(), keyOf(keys));
