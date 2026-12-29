/**
 * Keys as views name them: a key, after the keys held with it, joined by `+`, as `j`,
 * `shift+e`, `mod+enter`, `/`, `escape`. `mod` is ⌘ on a Mac and Ctrl elsewhere.
 */

/** A key pressed, as the browser tells it. */
export interface KeyPress {
  key: string;
  code?: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

const HELD = ["mod", "ctrl", "alt", "shift"] as const;
const SAME: Record<string, string> = {
  esc: "escape",
  return: "enter",
  " ": "space",
  spacebar: "space",
  del: "delete",
  up: "arrowup",
  down: "arrowdown",
  left: "arrowleft",
  right: "arrowright",
  cmd: "mod",
  meta: "mod",
  option: "alt",
  "⌫": "backspace",
  "⌦": "delete",
  "⏎": "enter",
  "⎋": "escape",
};

/** Whether keys here are a Mac's, where ⌘ does what Ctrl does elsewhere. */
export const macKeyboard = () =>
  typeof navigator !== "undefined" &&
  /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent || "");

/** A shortcut written one way: what is held in a fixed order, then the key, lowercase. */
export function shortcutName(shortcut: string) {
  // Menu items can also arrive as a Mac writes them.
  const text = shortcut
    .trim()
    .toLowerCase()
    .replace("⌘", "mod+")
    .replace("⌃", "ctrl+")
    .replace("⌥", "alt+")
    .replace("⇧", "shift+");
  // `+` itself is a key: `mod++`, or alone.
  const parts =
    text === "+"
      ? ["+"]
      : text.endsWith("++")
        ? [...text.slice(0, -2).split("+"), "+"]
        : text.split("+");
  const named = parts.map((part) => SAME[part] ?? part);
  const key = named.at(-1) ?? "";
  const held = HELD.filter((one) => named.slice(0, -1).includes(one));
  return [...held, key].join("+");
}

/**
 * The shortcut a key press is. A character's own shift is in the character, so `?` is
 * `?`, not `shift+/`; a letter's is named, as `shift+e`.
 */
export function pressedName(event: KeyPress, mac: boolean) {
  let key = SAME[event.key.toLowerCase()] ?? event.key.toLowerCase();
  // ⌥ changes the character a Mac types (⌥E is ´): the key is the one under the finger.
  const letter = /^Key([A-Z])$/.exec(event.code ?? "");
  if (event.altKey && letter) key = letter[1]!.toLowerCase();
  const held: string[] = [];
  if (mac ? event.metaKey : event.ctrlKey) held.push("mod");
  if (mac && event.ctrlKey) held.push("ctrl");
  if (event.altKey) held.push("alt");
  if (event.shiftKey && (/^[a-z]$/.test(key) || key.length > 1))
    held.push("shift");
  return [...held, key].join("+");
}

/** Whether a key press lands where words are written: a field, a text box, an editor. */
export function typingIn(target: unknown) {
  const element = target as {
    isContentEditable?: boolean;
    closest?: (selector: string) => unknown;
  } | null;
  return (
    !!element &&
    (element.isContentEditable === true ||
      !!element.closest?.(
        "input, textarea, select, [contenteditable]:not([contenteditable='false'])",
      ))
  );
}

const MAC_HELD: Record<string, string> = {
  mod: "⌘",
  ctrl: "⌃",
  alt: "⌥",
  shift: "⇧",
};
const OTHER_HELD: Record<string, string> = {
  mod: "Ctrl",
  ctrl: "Ctrl",
  alt: "Alt",
  shift: "Shift",
};
const KEYS: Record<string, [mac: string, other: string]> = {
  enter: ["↵", "Enter"],
  escape: ["Esc", "Esc"],
  backspace: ["⌫", "Backspace"],
  delete: ["⌦", "Del"],
  tab: ["⇥", "Tab"],
  space: ["Space", "Space"],
  arrowup: ["↑", "↑"],
  arrowdown: ["↓", "↓"],
  arrowleft: ["←", "←"],
  arrowright: ["→", "→"],
};

/** A shortcut as the system writes it: `⌘↵` on a Mac, `Ctrl+Enter` elsewhere. */
export function keyLabel(shortcut: string, mac: boolean) {
  if (mac && /^[⌘⌃⌥⇧]/.test(shortcut)) return shortcut;
  const parts = shortcutName(shortcut).split("+");
  const key = parts.pop() || "+";
  const shown =
    KEYS[key]?.[mac ? 0 : 1] ??
    (key.length === 1 || /^f\d+$/.test(key) ? key.toUpperCase() : key);
  const held = parts
    .filter(Boolean)
    .map((one) => (mac ? MAC_HELD : OTHER_HELD)[one] ?? one);
  return mac ? [...held, shown].join("") : [...held, shown].join("+");
}
