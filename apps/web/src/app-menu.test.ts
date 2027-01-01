import { expect, test } from "bun:test";
import { browserCommand, keyLabel, pressed } from "./app-menu";
import { add, addressOf, startWith, visit, START } from "./browse";
import { tabCommand } from "./strip";

const key = (key: string, held: Partial<KeyboardEvent> = {}) => ({
  key,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  metaKey: false,
  ...held,
});

test("a shortcut is pressed with exactly its keys, on Windows and Linux", () => {
  expect(
    pressed("CmdOrCtrl+Shift+O", key("O", { ctrlKey: true, shiftKey: true })),
  ).toBe(true);
  expect(pressed("CmdOrCtrl+Shift+O", key("o", { ctrlKey: true }))).toBe(false);
  expect(
    pressed("CmdOrCtrl+K", key("k", { ctrlKey: true, altKey: true })),
  ).toBe(false);
  expect(pressed("CmdOrCtrl+K", key("k", { metaKey: true }))).toBe(false);
  expect(pressed("Alt+Left", key("ArrowLeft", { altKey: true }))).toBe(true);
  expect(pressed("CmdOrCtrl++", key("=", { ctrlKey: true }))).toBe(true);
  expect(
    pressed("CmdOrCtrl++", key("+", { ctrlKey: true, shiftKey: true })),
  ).toBe(true);
  expect(pressed("CmdOrCtrl+-", key("-", { ctrlKey: true }))).toBe(true);
  expect(pressed("F11", key("F11"))).toBe(true);
});

test("a shortcut is written as each system writes it", () => {
  expect(keyLabel("Alt+CmdOrCtrl+N", true)).toBe("⌥⌘N");
  expect(keyLabel("Alt+CmdOrCtrl+N", false)).toBe("Ctrl+Alt+N");
  expect(keyLabel("Alt+Left", false)).toBe("Alt+←");
  expect(keyLabel("CmdOrCtrl++", true)).toBe("⌘+");
  expect(keyLabel("CmdOrCtrl+Shift+T", false)).toBe("Ctrl+Shift+T");
  expect(keyLabel("Ctrl+Shift+Tab", true)).toBe("⌃⇧⇥");
  expect(keyLabel("Ctrl+Tab", false)).toBe("Ctrl+Tab");
});

test("tab commands act on the tab in front, with nine choosing the last", () => {
  let state = visit(startWith("/"), "/one");
  const run = (id: string) => {
    state = tabCommand(id)!(state);
    return addressOf(state);
  };
  expect(run("back")).toBe("/");
  expect(run("forward")).toBe("/one");
  expect(run("new-tab")).toBe(START);
  state = visit(state, "/two");
  expect(run("close-tab")).toBe("/one");
  expect(run("reopen-tab")).toBe("/two");
  expect(run("next-tab")).toBe("/one");
  expect(run("previous-tab")).toBe("/two");
  expect(run("tab-3")).toBe("/two");
  for (let n = 3; n <= 10; n++) state = add(state, `/${n}`);
  expect(run("tab-1")).toBe("/one");
  expect(run("tab-8")).toBe("/8");
  expect(run("tab-9")).toBe("/10");
  expect(tabCommand("tab-0")).toBeUndefined();
});

test("desktop keys are left to the browser, including Ctrl Tab and its reverse", () => {
  const command = (name: string, init: Partial<KeyboardEvent>, tabs = true) =>
    browserCommand(key(name, init), tabs);
  for (const key of [
    "Tab",
    "t",
    "w",
    "1",
    "9",
    "j",
    "k",
    "i",
    "b",
    ",",
    "[",
    "]",
  ]) {
    for (const shiftKey of [true, false]) {
      expect(command(key, { ctrlKey: true, shiftKey })).toBeUndefined();
      expect(command(key, { metaKey: true, shiftKey })).toBeUndefined();
    }
  }
  expect(command("t", { altKey: true })).toBe("new-tab");
  expect(command("†", { altKey: true, code: "KeyT" })).toBe("new-tab");
  expect(command("w", { altKey: true })).toBe("close-tab");
  expect(command("t", { altKey: true }, false)).toBeUndefined();
  expect(command("9", { altKey: true, shiftKey: true })).toBeUndefined();
  expect(command("t", { altKey: true, ctrlKey: true })).toBeUndefined();
  expect(command("t", { altKey: true, isComposing: true })).toBeUndefined();
  expect(
    command("t", { altKey: true, defaultPrevented: true }),
  ).toBeUndefined();
});

test("the browser keeps toolbar focus on Windows and Linux and numbered tabs on Linux", () => {
  const saved = Object.getOwnPropertyDescriptor(navigator, "platform");
  const command = (name: string, shiftKey = false) =>
    browserCommand(key(name, { altKey: true, shiftKey }), true);
  try {
    for (const platform of ["MacIntel", "Win32", "Linux x86_64"]) {
      Object.defineProperty(navigator, "platform", {
        configurable: true,
        value: platform,
      });
      if (platform === "MacIntel")
        expect(command("T", true)).toBe("reopen-tab");
      else {
        expect(command("T", true)).toBeUndefined();
        expect(command("W", true)).toBe("reopen-tab");
      }
      expect(command("9")).toBe(
        platform.startsWith("Linux") ? undefined : "tab-9",
      );
    }
  } finally {
    if (saved) Object.defineProperty(navigator, "platform", saved);
    else Reflect.deleteProperty(navigator, "platform");
  }
});

test("the window reads desktop tab accelerators with exactly their modifiers", () => {
  expect(pressed("CmdOrCtrl+T", key("t", { ctrlKey: true }))).toBe(true);
  expect(
    pressed("CmdOrCtrl+W", key("w", { ctrlKey: true, shiftKey: true })),
  ).toBe(false);
  expect(
    pressed("CmdOrCtrl+1", key("&", { code: "Digit1", ctrlKey: true })),
  ).toBe(true);
  expect(
    pressed("CmdOrCtrl+1", key("1", { ctrlKey: true, altKey: true })),
  ).toBe(false);
  expect(pressed("Ctrl+Tab", key("Tab", { ctrlKey: true }))).toBe(true);
  expect(
    pressed("Ctrl+Shift+Tab", key("Tab", { ctrlKey: true, shiftKey: true })),
  ).toBe(true);
});
