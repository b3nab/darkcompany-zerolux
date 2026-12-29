import { afterEach, expect, test } from "bun:test";
import { setKernelFetch } from "@zerolux/chat";
import type { UiPiece } from "@zerolux/chat";
import { componentNames } from "./components";
import type { UiComponents } from "./components";
import { draftOf, saveDraft } from "@zerolux/chat";
import { diffParts } from "./diff";
import {
  callAction,
  draftKey,
  eventName,
  moduleHost,
  openAddress,
  receiveFile,
  sendFile,
  uiModule,
} from "./host";
import type { Here } from "./host";
import { listenToasts, useToast } from "./hooks";
import { emailPolicy, htmlText } from "./html";
import { keyLabel, pressedName, shortcutName, typingIn } from "./keys";
import { rowActions } from "./rows";
import type { KeyPress } from "./keys";
import {
  PALETTE,
  colorOf,
  initialsOf,
  isAddress,
  parseAddress,
  splitAddresses,
} from "./people";

afterEach(() => setKernelFetch());

const kernel = "http://192.0.2.4:4400";
const piece: UiPiece = {
  extension: "aspen.board",
  space: "session",
  name: "cards",
  title: "Cards",
  view: { kind: "native", entry: "ui/native/cards.js" },
};
const here: Here = {
  piece,
  context: { session_id: "s1" },
  kernel,
  save: async () => {},
  open: async () => {},
  copy: async () => {},
  chooseChat: async () => null,
  actors: [],
  go: () => {},
};
const schema = {
  type: "object",
  properties: { session_id: { type: "string" }, title: { type: "string" } },
};

/** A kernel that notes each request and answers with `answer`. */
function fake(answer: () => Response) {
  const asked: { url: string; method: string; body: unknown }[] = [];
  setKernelFetch(async (url, init) => {
    asked.push({
      url: String(url),
      method: init?.method ?? "GET",
      body:
        init?.body instanceof Blob
          ? await init.body.text()
          : init?.body && JSON.parse(String(init.body)),
    });
    return answer();
  });
  return asked;
}

test("a view's action runs in its extension, with the place it shows in where asked", async () => {
  const asked = fake(() => Response.json({ result: { id: "1" } }));
  expect(await callAction(here, "add", { title: "A" }, schema)).toEqual({
    id: "1",
  });
  await callAction(here, "add", { title: "B" });
  expect(asked.map((a) => [a.url, a.body])).toEqual([
    [`${kernel}/api/ext/aspen.board/add`, { session_id: "s1", title: "A" }],
    // An action that does not ask for the place does not get it.
    [`${kernel}/api/ext/aspen.board/add`, { title: "B" }],
  ]);
});

test("a file goes to an action as it is, and an action's file comes back with its name", async () => {
  const sent = fake(() => Response.json({ result: { kept: true } }));
  const file = new Blob(["hello"], { type: "text/plain" });
  expect(
    await sendFile(
      here,
      "upload",
      file,
      "notes 1.txt",
      { folder: "x" },
      schema,
    ),
  ).toEqual({ kept: true });
  const url = new URL(sent[0]!.url);
  expect(url.pathname).toBe("/api/ext/aspen.board/upload/file");
  expect(JSON.parse(url.searchParams.get("input")!)).toEqual({
    session_id: "s1",
    folder: "x",
  });
  expect(url.searchParams.get("name")).toBe("notes 1.txt");
  expect(sent[0]!.body).toBe("hello");

  const given = fake(
    () =>
      new Response("bytes", {
        headers: {
          "Content-Disposition":
            "inline; filename*=UTF-8''r%C3%A9sum%C3%A9.pdf",
        },
      }),
  );
  const got = await receiveFile(here, "download", { id: "7" });
  expect(got.name).toBe("résumé.pdf");
  expect(await got.blob.text()).toBe("bytes");
  expect(given[0]!.method).toBe("GET");
  expect(JSON.parse(new URL(given[0]!.url).searchParams.get("input")!)).toEqual(
    { id: "7" },
  );
});

test("an extension's own event may be named short; another's needs its full name", () => {
  expect(eventName("aspen.board", "changed")).toBe("aspen.board/changed");
  expect(eventName("aspen.board", "birch.notes/saved")).toBe(
    "birch.notes/saved",
  );
});

test("a view's bundle runs once the app defines its module host, and gets only the modules it is given", () => {
  const react = { marker: "react" };
  let running: string | undefined = "address-1";
  const host = moduleHost({ react }, () => running);
  (0,
  eval)(`globalThis.__zeroluxModule("ui/native/cards.js", function (module, exports, require) {
    exports.default = function Cards() { return null; };
    exports.seen = require("react");
  })`);
  const view = host.view("address-1");
  expect(typeof view).toBe("function");
  // A bundle that asks for anything else stops with what it may use.
  running = "address-2";
  expect(() =>
    (0,
    eval)(`globalThis.__zeroluxModule("ui/native/x.js", function (module, exports, require) {
      require("react-native");
    })`),
  ).toThrow();
  // One that gives no view says so.
  expect(() =>
    (0, eval)(`globalThis.__zeroluxModule("ui/native/y.js", function () {})`),
  ).toThrow();
  expect(host.view("address-2")).toBeUndefined();
});

test("an app gives every component a view may draw with", () => {
  const some = { Stack: () => null } as unknown as UiComponents;
  expect(() => uiModule(some)).toThrow();
  const all = Object.fromEntries(
    componentNames.map((name) => [name, () => null]),
  ) as unknown as UiComponents;
  const ui = uiModule(all);
  expect(Object.keys(ui)).toEqual(
    expect.arrayContaining([
      ...componentNames,
      "useAction",
      "useActionResult",
      "useOpen",
      "useCopy",
      "useChooseChat",
      "useWrite",
      "useRevision",
      "useCompact",
      "useParams",
      "useGo",
    ]),
  );
});

test("a view opens web addresses in the device's browser, and nothing else", async () => {
  const opened: string[] = [];
  const browsing: Here = {
    ...here,
    open: async (url) => void opened.push(url),
  };
  await openAddress(browsing, "https://accounts.example.com/sign-in?x=1");
  await openAddress(browsing, "http://192.0.2.4:4400/api/extensions/oauth");
  for (const url of ["javascript:alert(1)", "zerolux://chat/1", "file:///etc"])
    await expect(openAddress(browsing, url)).rejects.toThrow();
  await expect(openAddress(browsing, "not an address")).rejects.toThrow();
  expect(opened).toEqual([
    "https://accounts.example.com/sign-in?x=1",
    "http://192.0.2.4:4400/api/extensions/oauth",
  ]);
});

test("an app gives views the shortcuts and the toasts", () => {
  const all = Object.fromEntries(
    componentNames.map((name) => [name, () => null]),
  ) as unknown as UiComponents;
  const ui = uiModule(all);
  expect(typeof ui.useShortcuts).toBe("function");
  expect(typeof ui.useToast).toBe("function");
  // The calendars' helpers too, as the module exports them.
  expect(typeof ui.weeksOf).toBe("function");
  expect(componentNames).toEqual(
    expect.arrayContaining([
      "Item",
      "Html",
      "TokenInput",
      "Kbd",
      "TimeGrid",
      "MonthGrid",
      "MiniMonth",
    ]),
  );
});

test("an app that draws no Popover gives views a Sheet in its place, as a phone shows it", () => {
  const sheets: unknown[] = [];
  const all = {
    ...Object.fromEntries(componentNames.map((name) => [name, () => null])),
    Sheet: (props: unknown) => (sheets.push(props), null),
  } as unknown as UiComponents;
  const ui = uiModule(all);
  const Popover = ui.Popover as (props: object) => unknown;
  const drawn = Popover({
    open: true,
    onClose: () => {},
    anchor: "event",
    title: "Lunch",
    children: "words",
  }) as { type: unknown; props: Record<string, unknown> };
  expect(drawn.type).toBe(all.Sheet);
  expect(drawn.props).toMatchObject({ open: true, title: "Lunch" });
  // One of its own is kept.
  const own = () => null;
  expect(uiModule({ ...all, Popover: own }).Popover).toBe(own);
});

test("what a view says just happened reaches the app until it stops listening", () => {
  const heard: string[] = [];
  const stop = listenToasts((toast) => heard.push(toast.title));
  const show = useToast();
  show({ title: "Sent", action: { title: "Undo", onPress: () => {} } });
  stop();
  show({ title: "Archived" });
  expect(heard).toEqual(["Sent"]);
});

const press = (key: string, held: Partial<KeyPress> = {}): KeyPress => ({
  key,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...held,
});

test("a shortcut is one name however it is written", () => {
  expect(shortcutName("Shift+Mod+E")).toBe("mod+shift+e");
  expect(shortcutName("cmd+Return")).toBe("mod+enter");
  expect(shortcutName("esc")).toBe("escape");
  expect(shortcutName("mod++")).toBe("mod++");
  expect(shortcutName("⇧⌘M")).toBe("mod+shift+m");
  expect(shortcutName("⌘⌫")).toBe("mod+backspace");
});

test("a key press is named as shortcuts are, ⌘ on a Mac and Ctrl elsewhere", () => {
  expect(pressedName(press("j"), true)).toBe("j");
  expect(pressedName(press("Enter", { metaKey: true }), true)).toBe(
    "mod+enter",
  );
  expect(pressedName(press("Enter", { ctrlKey: true }), false)).toBe(
    "mod+enter",
  );
  // Ctrl on a Mac is not ⌘.
  expect(pressedName(press("Enter", { ctrlKey: true }), true)).toBe(
    "ctrl+enter",
  );
  // A character's shift is in the character; a letter's is named.
  expect(pressedName(press("?", { shiftKey: true }), true)).toBe("?");
  expect(pressedName(press("E", { shiftKey: true }), true)).toBe("shift+e");
  // ⌥ changes what a Mac types; the key under the finger counts.
  expect(pressedName(press("´", { altKey: true, code: "KeyE" }), true)).toBe(
    "alt+e",
  );
});

test("keys pressed where words are written are the writer's", () => {
  const inside = (selector: string) => ({
    closest: (asked: string) => (asked.includes(selector) ? {} : null),
  });
  expect(typingIn(inside("input"))).toBe(true);
  expect(typingIn(inside("textarea"))).toBe(true);
  expect(typingIn({ isContentEditable: true })).toBe(true);
  expect(typingIn({ closest: () => null })).toBe(false);
  expect(typingIn(null)).toBe(false);
});

test("keys are written as the system writes them", () => {
  expect(keyLabel("mod+enter", true)).toBe("⌘↵");
  expect(keyLabel("mod+enter", false)).toBe("Ctrl+Enter");
  expect(keyLabel("⌥⌘C", false)).toBe("Ctrl+Alt+C");
  expect(keyLabel("⌘⌫", false)).toBe("Ctrl+Backspace");
  expect(keyLabel("⇧⌘M", true)).toBe("⇧⌘M");
  expect(keyLabel("shift+e", true)).toBe("⇧E");
  expect(keyLabel("/", false)).toBe("/");
  expect(keyLabel("escape", true)).toBe("Esc");
});

test("an address is read with or without a name, and a bad one is told apart", () => {
  expect(parseAddress("Dana Ortiz <dana@example.com>")).toEqual({
    name: "Dana Ortiz",
    address: "dana@example.com",
  });
  expect(parseAddress('"Ortiz, Dana" <dana@example.com>')).toEqual({
    name: "Ortiz, Dana",
    address: "dana@example.com",
  });
  expect(parseAddress(" dana@example.com ")).toEqual({
    address: "dana@example.com",
  });
  expect(isAddress("Dana <dana@example.com>")).toBe(true);
  expect(isAddress("dana@mail.example.co")).toBe(true);
  for (const wrong of [
    "dana",
    "dana@",
    "dana@example",
    "da na@example.com",
    "",
  ])
    expect(isAddress(wrong)).toBe(false);
});

test("a pasted list splits into values, never inside quotes or brackets", () => {
  expect(
    splitAddresses(
      'aspen@example.com, "Birch, Cedar" <cedar@example.com>;maple@example.com\nolive@example.com,,',
    ),
  ).toEqual([
    "aspen@example.com",
    '"Birch, Cedar" <cedar@example.com>',
    "maple@example.com",
    "olive@example.com",
  ]);
  expect(splitAddresses("  ")).toEqual([]);
});

test("someone's mark: their initials, on a color their address keeps", () => {
  expect(initialsOf("Dana Ortiz")).toBe("DO");
  expect(initialsOf("Ana María de la Cruz")).toBe("AC");
  expect(initialsOf("Maya")).toBe("M");
  expect(initialsOf(undefined, "dana.ortiz@example.com")).toBe("DO");
  expect(initialsOf("", "1234@example.com")).toBe("?");
  const color = colorOf("dana@example.com");
  expect(color).toBeGreaterThanOrEqual(0);
  expect(color).toBeLessThan(PALETTE);
  expect(colorOf(" DANA@example.com")).toBe(color);
  // Different people spread over the palette.
  const colors = new Set(
    ["aspen", "birch", "cedar", "maple", "olive", "owner", "general"].map(
      (name) => colorOf(`${name}@example.com`),
    ),
  );
  expect(colors.size).toBeGreaterThan(2);
});

test("a message's document loads from the web only when allowed", () => {
  const closed = emailPolicy(false);
  expect(closed).toContain("default-src 'none'");
  expect(closed).not.toContain("http");
  expect(closed).toContain("form-action 'none'");
  const open = emailPolicy(true);
  expect(open).toMatch(/img-src data: https: http:/);
  expect(open).not.toContain("script-src");
});

test("an email's HTML as text keeps its lines and drops its tags", () => {
  expect(
    htmlText(
      "<html><head><style>p{color:red}</style></head><body><p>Hi Dana,</p><p>Fish &amp; chips at 5&nbsp;pm<br>Tom &#8211; &#x1F600;</p><ul><li>one</li><li>two</li></ul></body></html>",
    ),
  ).toBe("Hi Dana,\nFish & chips at 5 pm\nTom – 😀\n• one\n• two");
});

test("a row shows all its actions: the first from the leading edge, the others trailing", () => {
  const action = (label: string) => ({
    icon: "archive",
    label,
    onPress: () => {},
  });
  const all = ["a", "b", "c", "d", "e"].map(action);
  const { shown, leading, trailing } = rowActions(all);
  expect(shown).toEqual(all);
  expect(leading.map((each) => each.label)).toEqual(["a"]);
  expect(trailing.map((each) => each.label)).toEqual(["b", "c", "d", "e"]);
  expect(rowActions(undefined)).toEqual({
    shown: [],
    leading: [],
    trailing: [],
  });
});

test("a diff's parts are its @@ lines, counted in the order git gives them", () => {
  const parts = diffParts([
    { kind: "hunk", text: "@@ -1,2 +1,3 @@" },
    { kind: "same", text: "a" },
    { kind: "added", text: "b" },
    { kind: "hunk", text: "@@ -9 +10 @@ fn" },
    { kind: "removed", text: "c" },
  ]);
  expect(parts).toEqual([
    { index: 0, header: "@@ -1,2 +1,3 @@" },
    undefined,
    undefined,
    { index: 1, header: "@@ -9 +10 @@ fn" },
    undefined,
  ]);
});

test("a view's words wait under its place and name, apart from another place's", () => {
  const message = draftKey(here, "message");
  const elsewhere = draftKey(
    { ...here, context: { session_id: "s2" } },
    "message",
  );
  expect(message).not.toBe(elsewhere);
  expect(draftKey(here, "title")).not.toBe(message);
  saveDraft(message, "Fix the export");
  expect(draftOf(message)).toBe("Fix the export");
  expect(draftOf(elsewhere)).toBe("");
  saveDraft(message, "");
  expect(draftOf(message)).toBe("");
});
