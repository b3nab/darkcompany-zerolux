import { afterAll, afterEach, expect, test } from "bun:test";
import { act, useState } from "react";
import { Window } from "happy-dom";

// `bun run test` uses --parallel: every file has its own globals and module registry.
const browser = new Window({ url: "https://fixture.example.test" });
const globals = {
  window: browser,
  document: browser.document,
  navigator: browser.navigator,
  CSS: browser.CSS,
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
  requestAnimationFrame: browser.requestAnimationFrame.bind(browser),
  cancelAnimationFrame: browser.cancelAnimationFrame.bind(browser),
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

const { setKernelFetch } = await import("@zerolux/chat");
const { UiSpace } = await import("@zerolux/ui/host");
const { PlaceTitle, uiComponents } = await import("./native-ui");

/** What a test draws, in a place a view shows in, with no kernel behind it. */
async function draw(node: React.ReactNode) {
  setKernelFetch(async () => Response.json({ actions: [] }));
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root!.render(
      <UiSpace
        piece={{
          extension: "aspen.git",
          space: "session",
          name: "changes",
          title: "Changes",
          view: { kind: "native", entry: "" },
        }}
        context={{ session_id: "s1" }}
        kernel="http://192.0.2.4:4400"
        save={async () => {}}
        open={async () => {}}
        copy={async () => {}}
        chooseChat={async () => null}
        actors={[]}
        go={() => {}}
      >
        {node}
      </UiSpace>,
    ),
  );
}
const press = (element: Element) =>
  act(async () => {
    element.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });

test("a box ticks and unticks, and a mixed one ticked becomes ticked", async () => {
  const changed: boolean[] = [];
  const { Check } = uiComponents;
  await draw(
    <>
      <Check
        value="mixed"
        label="Include a.ts"
        onChange={(v) => changed.push(v)}
      />
      <Check value label="Include b.ts" onChange={(v) => changed.push(v)} />
      <Check
        value={false}
        label="Include c.ts"
        onChange={(v) => changed.push(v)}
      />
    </>,
  );
  const [mixed, on, off] = [...document.querySelectorAll('[role="checkbox"]')];
  expect(mixed!.getAttribute("aria-checked")).toBe("mixed");
  expect(on!.getAttribute("aria-checked")).toBe("true");
  expect(off!.getAttribute("aria-checked")).toBe("false");
  await press(mixed!);
  await press(on!);
  await press(off!);
  expect(changed).toEqual([true, false, true]);
});

test("a button with other ways does itself, and its arrow holds the others", async () => {
  const done: string[] = [];
  const { Button } = uiComponents;
  await draw(
    <Button
      title="Commit"
      variant="primary"
      onPress={() => done.push("commit")}
      menu={[{ title: "Commit and push", onPress: () => done.push("push") }]}
    />,
  );
  const [main, arrow] = [...document.querySelectorAll("button")];
  await press(main!);
  expect(done).toEqual(["commit"]);
  expect(arrow!.getAttribute("aria-haspopup")).toBe("menu");
  // A button without other ways is one button.
  await act(async () =>
    root!.render(<Button title="Push" onPress={() => {}} />),
  );
  expect(document.querySelectorAll("button").length).toBe(1);
});

test("a button is named for the Popover it opens to point at", async () => {
  const { Button } = uiComponents;
  await draw(<Button title="main" anchor="branch" onPress={() => {}} />);
  expect(document.querySelector('[data-anchor="branch"]')?.textContent).toBe(
    "main",
  );
});

test("a popover opens under the button it is opened from, along its start; beside a row", async () => {
  const { Button, ListItem, List } = uiComponents;
  // The app draws its own.
  const Popover = uiComponents.Popover!;
  const sides = async (anchor: "branch" | "row") => {
    await draw(
      <>
        <Button title="main" anchor="branch" onPress={() => {}} />
        <List>
          <ListItem title="Review" anchor="row" onPress={() => {}} />
        </List>
        <Popover open anchor={anchor} title="Branches" onClose={() => {}}>
          <p>Find a branch</p>
        </Popover>
      </>,
    );
    await act(async () => new Promise((done) => setTimeout(done, 50)));
    const popup = document.querySelector('[role="dialog"]')!;
    const said = [
      popup.getAttribute("data-side"),
      popup.getAttribute("data-align"),
    ];
    await act(async () => root!.unmount());
    root = undefined;
    document.body.replaceChildren();
    return said;
  };
  expect(await sides("branch")).toEqual(["bottom", "start"]);
  expect(await sides("row")).toEqual(["right", "start"]);
});

test("each part of a diff offers its first action on its @@ line, given its place and header", async () => {
  const asked: [string, number, string][] = [];
  const { Diff } = uiComponents;
  const patch = [
    "diff --git a/a.ts b/a.ts",
    "--- a/a.ts",
    "+++ b/a.ts",
    "@@ -1,2 +1,2 @@",
    "-old",
    "+new",
    " same",
    "@@ -9 +9,2 @@ function total",
    " kept",
    "+added",
  ].join("\n");
  await draw(
    <Diff
      patch={patch}
      path="a.ts"
      parts={(part) => [
        {
          title: part.index ? "Unstage" : "Stage",
          onPress: () => asked.push(["first", part.index, part.header]),
        },
        {
          title: "Discard this part",
          tone: "danger",
          onPress: () => asked.push(["discard", part.index, part.header]),
        },
      ]}
    />,
  );
  const first = [...document.querySelectorAll("button")].filter(
    (button) =>
      button.textContent === "Stage" || button.textContent === "Unstage",
  );
  expect(first.length).toBe(2);
  await press(first[1]!);
  expect(asked).toEqual([["first", 1, "@@ -9 +9,2 @@ function total"]]);
  // The rest wait in each part's menu, in sight without a hover.
  const menus = [
    ...document.querySelectorAll(
      '[aria-label$="actions"][aria-haspopup="menu"]',
    ),
  ];
  expect(menus.length).toBe(2);
  for (const menu of menus)
    expect(menu.className.split(" ")).toContain("opacity-100");
});

test("a Split named as its panel leaves the name to the panel", async () => {
  const { Split } = uiComponents;
  const split = (
    <Split
      label="Changes"
      list="files"
      detail="diff"
      open={false}
      onBack={() => {}}
    />
  );
  await draw(
    <PlaceTitle.Provider value="Changes">{split}</PlaceTitle.Provider>,
  );
  expect(document.querySelector("nav h2")).toBeNull();
  await act(async () => root!.render(split));
  expect(document.querySelector("nav h2")?.textContent).toBe("Changes");
});

test("a Split's list takes the height where it shows alone, its foot at the end", async () => {
  const { Split } = uiComponents;
  await draw(
    <Split
      label="Changes"
      list="files"
      footer="commit"
      detail="diff"
      open={false}
      onBack={() => {}}
    />,
  );
  const nav = document.querySelector("nav")!;
  expect(nav.lastElementChild!.textContent).toBe("commit");
  // The list's side and the list in it both grow: the foot is pushed to the end.
  for (const grows of [nav, nav.parentElement!])
    expect(grows.className.split(" ")).toContain("flex-1");
});

test("a box at the start of a row ticks without opening the row", async () => {
  const done: string[] = [];
  const { Check, ListItem, List } = uiComponents;
  await draw(
    <List>
      <ListItem
        title="export.ts"
        leading={
          <Check
            value={false}
            label="Include export.ts"
            onChange={() => done.push("tick")}
          />
        }
        onPress={() => done.push("open")}
      />
    </List>,
  );
  await press(document.querySelector('[role="checkbox"]')!);
  expect(done).toEqual(["tick"]);
  await press(document.querySelector("li button:not([role])")!);
  expect(done).toEqual(["tick", "open"]);
});

test("a row opens from anywhere on it with no press of its own, as its icon; what has one keeps it", async () => {
  const done: string[] = [];
  const { Icon, IconButton, List, ListItem, Text } = uiComponents;
  await draw(
    <List>
      <ListItem
        title="notes.md"
        leading={<Icon name="file" />}
        accessory={
          <>
            <Text>2 KB</Text>
            <IconButton
              icon="download"
              label="Download notes.md"
              onPress={() => done.push("download")}
            />
          </>
        }
        onPress={() => done.push("open")}
      />
    </List>,
  );
  const row = document.querySelector("li")!;
  // The icon before its title, and the words after it.
  await press(row.querySelector("svg")!);
  expect(done).toEqual(["open"]);
  await press(
    [...row.querySelectorAll("*")].find(
      (part) => !part.children.length && part.textContent === "2 KB",
    )!,
  );
  expect(done).toEqual(["open", "open"]);
  await press(row.querySelector('[aria-label="Download notes.md"]')!);
  expect(done).toEqual(["open", "open", "download"]);
  // Its own button, as the keyboard presses it: once.
  await press(row.querySelector("button:not([aria-label])")!);
  expect(done).toEqual(["open", "open", "download", "open"]);
});
