import { createContext, useEffect, useEffectEvent, useState } from "react";
import { MenuIcon } from "lucide-react";
import {
  desktopConnection,
  drawsWindowControls,
  macKeys,
  useDesktopEvent,
} from "./desktop";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Kbd } from "@/components/ui/kbd";

/** A command of the desktop's menu, its shortcut as the menu writes it: `CmdOrCtrl+Shift+N`. */
interface MenuCommand {
  id: string;
  label: string;
  keys: string | null;
}

/** A place in the bar, listed in Go. */
interface MenuSection {
  path: string;
  label: string;
}

const invoke = async <T,>(command: string, args?: Record<string, unknown>) => {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(command, args);
};

const arrows: Record<string, string> = { Left: "←", Right: "→" };

/** A shortcut's modifiers and its key, as the menu writes it: `CmdOrCtrl++` is ⌘ and +. */
function parts(keys: string) {
  const at = keys.endsWith("++") ? keys.length - 2 : keys.lastIndexOf("+");
  const key = at < 0 ? keys : keys.slice(at + 1);
  const held = at < 0 ? [] : keys.slice(0, at).split("+");
  return { key, has: (name: string) => held.includes(name) };
}

/** A shortcut as this system writes it: `⌥⌘N` on a Mac, `Ctrl+Alt+N` elsewhere. */
export function keyLabel(keys: string, mac = macKeys()) {
  const { key, has } = parts(keys);
  const shown =
    arrows[key] ?? (key === "Tab" ? (mac ? "⇥" : "Tab") : key.toUpperCase());
  if (mac)
    return `${has("Ctrl") ? "⌃" : ""}${has("Alt") ? "⌥" : ""}${has("Shift") ? "⇧" : ""}${has("CmdOrCtrl") ? "⌘" : ""}${shown}`;
  return [
    (has("CmdOrCtrl") || has("Ctrl")) && "Ctrl",
    has("Alt") && "Alt",
    has("Shift") && "Shift",
    shown,
  ]
    .filter(Boolean)
    .join("+");
}

/** The browser keeps its own tab, search, settings and download shortcuts. */
export const appKeys = (key: string) =>
  `${desktopConnection() ? "CmdOrCtrl" : "Alt"}+${key}`;

const browserCommands: MenuCommand[] = [
  { id: "new-session", label: "New Session", keys: "Alt+I" },
  { id: "new-chat", label: "New Chat", keys: "Alt+Shift+N" },
  { id: "settings", label: "Settings", keys: "Alt+," },
  { id: "command-menu", label: "Command Menu", keys: "Alt+K" },
  { id: "sidebar", label: "Toggle Sidebar", keys: "Alt+B" },
  { id: "panel", label: "Toggle Panel", keys: "Alt+J" },
];
// Firefox on Linux uses Alt and the digits for its own tabs.
export const tabNumbers = () =>
  !!desktopConnection() || !/Linux/.test(globalThis.navigator?.platform);

const browserTabs: MenuCommand[] = [
  ...browserCommands,
  { id: "back", label: "Back", keys: "Alt+[" },
  { id: "forward", label: "Forward", keys: "Alt+]" },
  { id: "new-tab", label: "New Tab", keys: "Alt+T" },
  { id: "close-tab", label: "Close Tab", keys: "Alt+W" },
  // Shift+Alt+T focuses the browser toolbar on Windows and Linux.
  {
    id: "reopen-tab",
    label: "Reopen Closed Tab",
    get keys() {
      return macKeys() ? "Alt+Shift+T" : "Alt+Shift+W";
    },
  },
];
const numberedTabs = [
  ...browserTabs,
  ...Array.from({ length: 9 }, (_, i) => ({
    id: `tab-${i + 1}`,
    label: i === 8 ? "Last Tab" : `Tab ${i + 1}`,
    keys: `Alt+${i + 1}`,
  })),
];
const shortcuts = (tabs: boolean) =>
  !tabs ? browserCommands : tabNumbers() ? numberedTabs : browserTabs;

type Keys = Pick<
  KeyboardEvent,
  "key" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey"
> &
  Partial<Pick<KeyboardEvent, "code">>;

/**
 * A shortcut in a browser or on Windows and Linux. Option can change what a key writes.
 */
export function pressed(keys: string, event: Keys) {
  const { key, has } = parts(keys);
  const plus = key === "+" && (event.key === "+" || event.key === "=");
  const digit = event.code === `Digit${key}`;
  const option =
    has("Alt") &&
    !event.ctrlKey &&
    (event.code === `Key${key}` ||
      (key === "[" && event.code === "BracketLeft") ||
      (key === "]" && event.code === "BracketRight") ||
      (key === "," && event.code === "Comma"));
  return (
    event.ctrlKey === (has("CmdOrCtrl") || has("Ctrl")) &&
    event.altKey === has("Alt") &&
    (plus || event.shiftKey === has("Shift")) &&
    !event.metaKey &&
    (plus ||
      digit ||
      option ||
      event.key.toLowerCase() ===
        (key === "Left" || key === "Right" ? `Arrow${key}` : key).toLowerCase())
  );
}

export function browserCommand(
  event: Keys &
    Partial<Pick<KeyboardEvent, "isComposing" | "defaultPrevented" | "target">>,
  tabs: boolean,
) {
  if (
    !event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.isComposing ||
    event.defaultPrevented
  )
    return;
  // Option writes characters on a Mac. Leave those to the field.
  if (
    macKeys() &&
    (event.target as Element | null)?.closest?.(
      "input, textarea, select, [contenteditable]",
    )
  )
    return;
  return shortcuts(tabs).find((c) => c.keys && pressed(c.keys, event))?.id;
}

/** The keys of a call, as Google Meet has them: read by the page on every system. */
export const callKeys = {
  microphone: "CmdOrCtrl+D",
  camera: "CmdOrCtrl+E",
} as const;

/** Whether a shortcut with ⌘, or Ctrl where there is none, is pressed. */
export const pressedHere = (keys: string, event: KeyboardEvent) =>
  macKeys()
    ? event.metaKey &&
      !event.ctrlKey &&
      pressed(keys, {
        key: event.key,
        code: event.code,
        ctrlKey: true,
        altKey: event.altKey,
        shiftKey: event.shiftKey,
        metaKey: false,
      })
    : pressed(keys, event);

let sections: MenuSection[] = [];

/** The places in the bar, in their order. */
export function reportSections(shown: MenuSection[]) {
  if (!desktopConnection()) return;
  const next = JSON.stringify(shown);
  if (next === JSON.stringify(sections)) return;
  sections = shown;
  void invoke("menu_sections", { sections: shown }).catch(() => {});
}

/** A command of the desktop's menu, as its item would run it. */
export function runMenuCommand(id: string) {
  void invoke("menu_run", { id }).catch(() => {});
}

/** Runs one of the window's own commands, as its menu or its keys do. */
export const RunCommand = createContext<(id: string) => void>(() => {});

/** The window's menu, from its button or keys, where the window draws its own title bar. */
function openMenu(x = 8, y = 40) {
  void invoke("menu_popup", { x, y }).catch(() => {});
}

/**
 * The window's part in the desktop's menu: it runs the commands that are its own. On Windows
 * and Linux, where the menu is its button's, it also reads the shortcuts, and Alt or F10 opens
 * the menu. Gives the commands, for the list of shortcuts.
 */
export function useAppMenu(run: (id: string) => void, tabs: boolean) {
  useDesktopEvent("zerolux-command", run);
  const runHere = useEffectEvent(run);
  const [commands, setCommands] = useState<MenuCommand[]>([]);
  useEffect(() => {
    if (desktopConnection()) return;
    const down = (event: KeyboardEvent) => {
      const id = browserCommand(event, tabs);
      if (!id) return;
      event.preventDefault();
      runHere(id);
    };
    window.addEventListener("keydown", down, true);
    return () => window.removeEventListener("keydown", down, true);
  }, [tabs]);
  useEffect(() => {
    if (desktopConnection())
      invoke<MenuCommand[]>("menu_commands").then(setCommands, () => {});
  }, []);
  useEffect(() => {
    if (!drawsWindowControls() || !commands.length) return;
    // Alt pressed and let go with nothing else opens the menu, as in Windows' own apps.
    let alone = false;
    const down = (event: KeyboardEvent) => {
      alone = event.key === "Alt" && !event.repeat;
      if (event.defaultPrevented || event.isComposing) return;
      const bare =
        !event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey;
      if (event.key === "F10" && bare) {
        event.preventDefault();
        openMenu();
        return;
      }
      const id = commands.find((c) => c.keys && pressed(c.keys, event))?.id;
      if (!id) return;
      event.preventDefault();
      runMenuCommand(id);
    };
    const up = (event: KeyboardEvent) => {
      if (event.key === "Alt" && alone) {
        event.preventDefault();
        openMenu();
      }
      alone = false;
    };
    const cancel = () => {
      alone = false;
    };
    addEventListener("keydown", down);
    addEventListener("keyup", up);
    addEventListener("pointerdown", cancel);
    return () => {
      removeEventListener("keydown", down);
      removeEventListener("keyup", up);
      removeEventListener("pointerdown", cancel);
    };
  }, [commands]);
  useEffect(() => {
    if (!desktopConnection() || drawsWindowControls() || !commands.length)
      return;
    // On a Mac the web view takes ⌃Tab and, unlike the keys with ⌘, never gives it back to the
    // menu: the page runs what the menu says of it.
    const down = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const id = commands.find(
        (c) => c.keys?.startsWith("Ctrl+") && pressed(c.keys, event),
      )?.id;
      if (!id) return;
      event.preventDefault();
      runMenuCommand(id);
    };
    window.addEventListener("keydown", down, true);
    return () => window.removeEventListener("keydown", down, true);
  }, [commands]);
  return desktopConnection() ? commands : shortcuts(tabs);
}

/** The menu's button, where the window draws its own title bar: Windows and Linux. */
export function MenuButton() {
  if (!drawsWindowControls()) return null;
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label="Main menu"
      title="Main menu"
      onClick={(event) => {
        const { left, bottom } = event.currentTarget.getBoundingClientRect();
        openMenu(left, bottom + 4);
      }}
    >
      <MenuIcon />
    </Button>
  );
}

/** Every shortcut of the app, as this system writes them. */
export function KeyboardShortcuts({
  commands,
  open,
  onOpenChange,
}: {
  commands: MenuCommand[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const mac = macKeys();
  const rows: [string, string][] = [
    ...commands.flatMap((c): [string, string][] =>
      c.keys ? [[c.label.replace(/…$/, ""), keyLabel(c.keys, mac)]] : [],
    ),
    ["Mute or unmute in a call", keyLabel(callKeys.microphone, mac)],
    ["Camera on or off in a call", keyLabel(callKeys.camera, mac)],
    ["Talk while muted in a call", "Hold Space"],
    ["Panel tabs by place", keyLabel("CmdOrCtrl+Alt+1…9", mac)],
    ["Move the focused tab", keyLabel("Shift+←/→", mac)],
    ["Open a context menu", keyLabel("Shift+F10", mac)],
    ["Leave the shell", `Esc then ${keyLabel("Tab", mac)}`],
  ];
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[80vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
        </DialogHeader>
        <dl className="flex flex-col gap-1 text-sm">
          {rows.map(([label, keys]) => (
            <div key={label} className="flex items-center justify-between py-1">
              <dt className="text-muted-foreground">{label}</dt>
              <dd>
                <Kbd>{keys}</Kbd>
              </dd>
            </div>
          ))}
        </dl>
      </DialogContent>
    </Dialog>
  );
}
