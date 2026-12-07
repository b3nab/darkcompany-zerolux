import { afterAll, afterEach, expect, test } from "bun:test";
import { act, useState } from "react";
import { Window } from "happy-dom";

// `bun run test` uses --parallel: every file has its own globals and module registry.
const browser = new Window({ url: "https://fixture.example.test" });
const globals = {
  window: browser,
  document: browser.document,
  navigator: browser.navigator,
  DOMParser: browser.DOMParser,
  Node: browser.Node,
  Element: browser.Element,
  HTMLElement: browser.HTMLElement,
  HTMLInputElement: browser.HTMLInputElement,
  HTMLIFrameElement: browser.HTMLIFrameElement,
  Event: browser.Event,
  KeyboardEvent: browser.KeyboardEvent,
  MouseEvent: browser.MouseEvent,
  MutationObserver: browser.MutationObserver,
  getComputedStyle: browser.getComputedStyle.bind(browser),
  IS_REACT_ACT_ENVIRONMENT: true,
};
const previous = Object.keys(globals).map(
  (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const,
);
for (const [key, value] of Object.entries(globals))
  Object.defineProperty(globalThis, key, {
    configurable: true,
    writable: true,
    value,
  });

const { createRoot } = await import("react-dom/client");
const { emailDocument, emailHeight, macKeyboard } =
  await import("@zerolux/ui/host");
const { useShortcuts } = await import("@zerolux/ui");
const { TokenInput } = await import("./native-tokens");
let root: ReturnType<typeof createRoot> | undefined;

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
});
afterAll(async () => {
  await browser.happyDOM.abort();
  for (const [key, descriptor] of previous)
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
});

const look = {
  scheme: "dark" as const,
  text: "#eee",
  muted: "#999",
  link: "#8cd",
  line: "#333",
  font: "system-ui",
};

/** The body of a shown message, parsed back. */
const body = (html: string) =>
  new DOMParser().parseFromString(html, "text/html");

test("nothing in a message runs, sends or navigates", () => {
  const { html } = emailDocument(
    `<meta http-equiv="refresh" content="0;url=https://evil.example"><base href="https://evil.example/">
     <script>alert(1)</script><p onclick="alert(2)" onmouseover="x()">Hi</p>
     <a href="javascript:alert(3)">bad</a><a href="https://ok.example/x" target="_blank">ok</a>
     <iframe src="https://evil.example"></iframe><object data="x"></object>
     <form action="https://evil.example"><input name="a"></form><img src="data:text/html,<b>x</b>">`,
    { look },
  );
  const doc = body(html);
  expect(
    doc.querySelectorAll("script, iframe, object, base, form").length,
  ).toBe(0);
  // Only the policy's own meta stays.
  expect(
    [...doc.querySelectorAll("meta[http-equiv]")].map((one) =>
      one.getAttribute("http-equiv"),
    ),
  ).toEqual(["Content-Security-Policy"]);
  expect(doc.querySelector("p")!.getAttributeNames()).toEqual([]);
  const [bad, ok] = [...doc.querySelectorAll("a")];
  expect(bad!.hasAttribute("href")).toBe(false);
  expect(ok!.getAttribute("href")).toBe("https://ok.example/x");
  expect(ok!.hasAttribute("target")).toBe(false);
  // A form's fields stay, without the form.
  expect(doc.querySelector("input")).not.toBeNull();
  expect(doc.querySelector("img")!.hasAttribute("src")).toBe(false);
});

test("what loads from the web is counted, and held back unless allowed", () => {
  const source = `<img src="https://cdn.example/a.png"><img src="//cdn.example/b.png"><img src="data:image/png;base64,AAAA">
    <div style="background-image:url('https://cdn.example/bg.png')">x</div>
    <style>@import url(https://cdn.example/x.css); .a{background:url(http://cdn.example/c.png)}</style>`;
  const held = emailDocument(source, { look });
  expect(held.remote).toBe(5);
  const doc = body(held.html);
  const sources = [...doc.querySelectorAll("img")].map((one) =>
    one.getAttribute("src"),
  );
  expect(sources).toEqual([null, null, "data:image/png;base64,AAAA"]);
  expect(held.html).not.toContain("cdn.example");
  expect(
    doc
      .querySelector('meta[http-equiv="Content-Security-Policy"]')!
      .getAttribute("content"),
  ).not.toContain("https:");

  const allowed = emailDocument(source, { look, allowRemote: true });
  expect(allowed.remote).toBe(5);
  expect(allowed.html).toContain("https://cdn.example/a.png");
  expect(allowed.html).toContain("https://cdn.example/bg.png");
});

test("quoted earlier messages fold, and only a message that paints itself keeps its page", () => {
  const reply = emailDocument(
    `<div>Yes, Thursday works.</div><div class="gmail_quote">On Tue, Aspen wrote:<blockquote class="gmail_quote">Thursday?</blockquote></div>`,
    { look },
  );
  const doc = body(reply.html);
  const fold = doc.querySelector("details[data-quoted]")!;
  expect(fold.querySelector(".gmail_quote")).not.toBeNull();
  expect(fold.hasAttribute("open")).toBe(false);
  expect(doc.querySelectorAll("details").length).toBe(1);
  expect(reply.designed).toBe(false);
  // A plain one in a dark theme: the theme's ink over its own.
  expect(reply.html).toContain("color-scheme:dark");

  const signed = emailDocument(
    `<p>Hi</p><span style="color:#888">Birch - Operations</span>`,
    { look },
  );
  expect(signed.designed).toBe(false);
  const newsletter = emailDocument(
    `<table bgcolor="#f3f1ec"><tr><td>Issue 48</td></tr></table>`,
    { look },
  );
  expect(newsletter.designed).toBe(true);
  expect(newsletter.html).toContain("color-scheme:light");
});

test("a message keeps what it says of its whole page, and the frame's rules for it come last", () => {
  const { html } = emailDocument(
    `<html dir="rtl" lang="he" onclick="x()" style="height:100%"><head><style>html,body{height:100%!important;overflow:hidden}</style></head>
     <body class="letter" bgcolor="#fdf6e3" style="font-family:Georgia;margin:0" onload="alert(1)"><p>Hi</p></body></html>`,
    { look },
  );
  const doc = body(html);
  // Which way it reads and its language stay on its root; nothing else of the root does.
  expect(
    doc.documentElement.getAttributeNames().sort((a, b) => a.localeCompare(b)),
  ).toEqual(["dir", "lang"]);
  expect(doc.documentElement.getAttribute("dir")).toBe("rtl");
  // Its body is its own: the font and colors it gives its page, without what would run.
  expect(
    doc.body.getAttributeNames().sort((a, b) => a.localeCompare(b)),
  ).toEqual(["bgcolor", "class", "style"]);
  expect(doc.body.getAttribute("style")).toContain("Georgia");
  // Its own styles are there, and after them the frame's: the last word on how tall its
  // page is and what it cuts off is not the message's.
  const styles = [...doc.head.querySelectorAll("style")].map(
    (one) => one.textContent ?? "",
  );
  const own = styles.findIndex((css) => css.includes("overflow:hidden"));
  expect(own).toBeGreaterThan(0);
  expect(own).toBeLessThan(styles.length - 1);
  expect(styles.at(-1)).not.toContain("overflow:hidden");
});

test("a message is measured with its frame at no height, and the frame left as it was", () => {
  // A page made to fill its window is as tall as its frame: only at no height does it say
  // how tall what it holds is. What floats out of its body counts too.
  const heights: string[] = [];
  const frame = {
    style: { height: "300px" },
    contentDocument: {
      body: {
        getBoundingClientRect: () => {
          heights.push(frame.style.height);
          return { bottom: frame.style.height === "0px" ? 7.2 : 300 };
        },
        get scrollHeight() {
          heights.push(frame.style.height);
          return frame.style.height === "0px" ? 139 : 300;
        },
      },
      documentElement: {
        get scrollHeight() {
          heights.push(frame.style.height);
          return frame.style.height === "0px" ? 160 : 300;
        },
      },
    },
  };
  expect(emailHeight(frame as unknown as HTMLIFrameElement)).toBe(160);
  expect(new Set(heights)).toEqual(new Set(["0px"]));
  expect(frame.style.height).toBe("300px");
  // Its body alone, when nothing reaches below it; a frame with no document yet is nothing.
  frame.contentDocument.documentElement = { scrollHeight: 0 } as never;
  Object.defineProperty(frame.contentDocument.body, "scrollHeight", {
    value: 0,
  });
  expect(emailHeight(frame as unknown as HTMLIFrameElement)).toBe(8);
  expect(
    emailHeight({ contentDocument: null } as unknown as HTMLIFrameElement),
  ).toBe(0);
});

/** A field whose value is typed as a person types it. */
async function type(field: HTMLInputElement, text: string) {
  const set = Object.getOwnPropertyDescriptor(
    browser.HTMLInputElement.prototype,
    "value",
  )!.set!;
  await act(async () => {
    set.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const key = (target: EventTarget, name: string) =>
  act(async () => {
    target.dispatchEvent(
      new KeyboardEvent("keydown", { key: name, bubbles: true }),
    );
  });

test("a token field adds on Enter and on a comma, marks bad addresses and gives back the last on Backspace", async () => {
  const changes: string[][] = [];
  function Field() {
    const [values, setValues] = useState(["aspen@example.com"]);
    return (
      <TokenInput
        label="To"
        addresses
        values={values}
        onChange={(next) => {
          changes.push(next);
          setValues(next);
        }}
      />
    );
  }
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root!.render(<Field />));
  const field = document.querySelector("input") as unknown as HTMLInputElement;
  await type(field, "Birch <birch@example.com>");
  await key(field, "Enter");
  await type(field, "cedar@example.com, not an address,");
  expect(changes.at(-1)).toEqual([
    "aspen@example.com",
    "Birch <birch@example.com>",
    "cedar@example.com",
    "not an address",
  ]);
  // A wrong one says so to those who hear the screen too.
  expect(document.querySelectorAll('[aria-label^="Remove"]').length).toBe(4);
  expect(document.body.innerHTML).toContain("text-destructive");
  await key(field, "Backspace");
  expect(changes.at(-1)).toEqual([
    "aspen@example.com",
    "Birch <birch@example.com>",
    "cedar@example.com",
  ]);
});

test("shortcuts work on the view, not while words are typed, unless held with mod", async () => {
  const ran: string[] = [];
  function View() {
    useShortcuts({
      e: () => ran.push("e"),
      "mod+enter": () => ran.push("send"),
    });
    return <input aria-label="Reply" />;
  }
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root!.render(<View />));
  const field = document.querySelector("input")!;
  await key(document.body, "e");
  await key(field, "e");
  await act(async () => {
    field.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        // ⌘ on a Mac, Ctrl elsewhere.
        ...(macKeyboard() ? { metaKey: true } : { ctrlKey: true }),
        bubbles: true,
      }),
    );
  });
  expect(ran).toEqual(["e", "send"]);
});

test("what ends a token field's line is pressed but not tabbed through", async () => {
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root!.render(
      <TokenInput
        label="To"
        plain
        values={[]}
        onChange={() => {}}
        accessory={<button type="button">Cc</button>}
      />,
    ),
  );
  const cc = [...document.querySelectorAll("button")].find(
    (button) => button.textContent === "Cc",
  )!;
  expect(cc.getAttribute("tabindex")).toBe("-1");
  expect(document.querySelector("input")!.getAttribute("tabindex")).toBeNull();
});
