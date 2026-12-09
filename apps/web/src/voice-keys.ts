import { keyLabel } from "./app-menu";
import { macKeys } from "./desktop";
import { stored } from "./stored";

/**
 * The key held to talk to the voice line, as the menu writes shortcuts, free on each system:
 * Option Shift Space on a Mac (Control Option Space switches its keyboards, Option Space is
 * other apps'), Ctrl Shift Space elsewhere (Ctrl Alt Space is what AltGr Space sends).
 */
export const defaultHoldKeys = (mac = macKeys()) =>
  mac ? "Alt+Shift+Space" : "Ctrl+Shift+Space";

type Keys = Pick<
  KeyboardEvent,
  "code" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey"
> &
  Partial<Pick<KeyboardEvent, "getModifierState">>;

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

/** The key chosen on this device, or the system's default. */
export const holdKeys = stored<string>(
  "zerolux-voice-hold",
  defaultHoldKeys(),
  (value): value is string => typeof value === "string" && !!keyOf(value),
);

/** A physical key as a shortcut names it: the same whatever Option makes it type. */
const named = (code: string) =>
  code.startsWith("Key")
    ? code.slice(3)
    : code.startsWith("Digit")
      ? code.slice(5)
      : code;

/** The modifiers a shortcut holds, as an event says them. */
function held(keys: string, mac = macKeys()) {
  const parts = keys.split("+").slice(0, -1);
  const command = parts.includes("CmdOrCtrl");
  return {
    ctrlKey: parts.includes("Ctrl") || (command && !mac),
    altKey: parts.includes("Alt"),
    shiftKey: parts.includes("Shift"),
    metaKey: command && mac,
  };
}

/**
 * Whether these keys, pressed, are the shortcut. Never with AltGr down off a Mac: it sends
 * Ctrl and Alt with what it types, as `@` or `{`, and the space after them.
 */
export function holds(keys: string, event: Keys, mac = macKeys()) {
  if (!mac && event.getModifierState?.("AltGraph")) return false;
  const want = held(keys, mac);
  return (
    named(event.code) === keyOf(keys) &&
    event.ctrlKey === want.ctrlKey &&
    event.altKey === want.altKey &&
    event.shiftKey === want.shiftKey &&
    event.metaKey === want.metaKey
  );
}

/** Whether a key let go ends the shortcut held: its key, or one of its modifiers. */
export function letGo(
  keys: string,
  event: Pick<KeyboardEvent, "code">,
  mac = macKeys(),
) {
  const modifier = MODIFIERS[event.code];
  if (!modifier) return named(event.code) === keyOf(keys);
  const want = held(keys, mac);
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
export function pressedKeys(event: Keys, mac = macKeys()) {
  if (MODIFIERS[event.code]) return undefined;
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
