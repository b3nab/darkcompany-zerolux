import { afterAll, afterEach, expect, test } from "bun:test";
import { act, useState } from "react";
import type { ReactNode } from "react";
import { Window } from "happy-dom";

// `bun run test` uses --parallel: every file has its own globals and module registry.
const browser = new Window({ url: "https://fixture.example.test" });
const globals = {
  window: browser,
  document: browser.document,
  navigator: browser.navigator,
  Node: browser.Node,
  Element: browser.Element,
  HTMLElement: browser.HTMLElement,
  Event: browser.Event,
  InputEvent: browser.InputEvent,
  MouseEvent: browser.MouseEvent,
  PointerEvent: browser.PointerEvent,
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
const { uiComponents } = await import("./native-ui");
const { PageColumn, PageHost, PagePlace } = await import("./page-host");
const { Touched } = await import("./shell");
const { Written } = await import("./written");
const { Split } = uiComponents;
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

const NOTES = "x:aspen.notes/notes";
const FILES = "x:birch.files/files";

/** An extension's page as views draw it: folders in its Split's list, the one picked beside. */
function Notes({ label = "Folders" }: { label?: string }) {
  const [folder, setFolder] = useState("Inbox");
  return (
    <Split
      label={label}
      actions={<button type="button">Add folder</button>}
      list={["Inbox", "Archive"].map((name) => (
        <button key={name} type="button" onClick={() => setFolder(name)}>
          {name}
        </button>
      ))}
      detail={<p data-detail>{folder}</p>}
      open
      onBack={() => {}}
    />
  );
}

/**
 * The app's layout in small: the first column showing a page's list (while `columned`), and a
 * tab on a page. Two pages: Notes, and Files with its "Locations".
 */
function Shell({
  columned = true,
  listed = NOTES,
  tab = NOTES,
  view = <Notes />,
  open = () => {},
}: {
  columned?: boolean;
  listed?: string;
  tab?: string | null;
  view?: ReactNode;
  open?: () => void;
}) {
  return (
    <PageHost
      pages={[
        { section: NOTES, title: "Notes", view },
        { section: FILES, title: "Files", view: <Notes label="Locations" /> },
      ]}
      columned={(section) => columned && section === listed}
    >
      <aside>
        <PageColumn section={listed} open={open} />
      </aside>
      {tab && (
        <section aria-label="Tab">
          <PagePlace section={tab} />
        </section>
      )}
    </PageHost>
  );
}

async function draw(node: ReactNode) {
  if (!root) {
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  }
  await act(async () => root!.render(node));
}

const column = () => document.querySelector("aside")!;
const tab = () => document.querySelector('section[aria-label="Tab"]')!;
const button = (within: Element, name: string) =>
  [...within.querySelectorAll("button")].find(
    (one) => one.textContent === name,
  )!;

test("a page's Split shows its list in the first column and only what it opens in the page", async () => {
  await draw(<Shell />);
  const list = column().querySelector('nav[aria-label="Folders"]');
  expect(list).not.toBeNull();
  expect(list!.querySelector("h2")?.textContent).toBe("Folders");
  expect(button(list!, "Add folder")).toBeDefined();
  expect(button(list!, "Archive")).toBeDefined();
  expect(tab().querySelector("nav")).toBeNull();
  expect(tab().querySelector("[data-detail]")?.textContent).toBe("Inbox");
});

test("picking in the column changes the page, and opens it", async () => {
  let opened = 0;
  await draw(<Shell open={() => opened++} />);
  await act(async () => button(column(), "Archive").click());
  expect(tab().querySelector("[data-detail]")?.textContent).toBe("Archive");
  expect(opened).toBe(1);
});

test("without the column, the Split keeps its list beside what it opens", async () => {
  await draw(<Shell columned={false} />);
  expect(tab().querySelector('nav[aria-label="Folders"]')).not.toBeNull();
  expect(tab().querySelector("[data-detail]")?.textContent).toBe("Inbox");
  // The column only names the page.
  expect(column().querySelector("nav")).toBeNull();
  expect(column().querySelector("h2")?.textContent).toBe("Notes");
});

test("a Split outside a hosted page draws its list beside what it opens", async () => {
  await draw(<Notes />);
  const screen = document.querySelector("[data-screen]")!;
  expect(screen.querySelector('nav[aria-label="Folders"]')).not.toBeNull();
  expect(screen.querySelector("[data-detail]")).not.toBeNull();
});

test("a page with no tab keeps its state in the column; its tab opened later shows it", async () => {
  await draw(<Shell tab={null} />);
  await act(async () => button(column(), "Archive").click());
  expect(
    document.querySelector("[data-detail]")?.closest("[hidden]"),
  ).not.toBeNull();
  await draw(<Shell />);
  expect(tab().querySelector("[data-detail]")?.textContent).toBe("Archive");
});

test("the list moving into the column keeps the focus and what was picked", async () => {
  await draw(<Shell columned={false} />);
  await act(async () => button(tab(), "Archive").click());
  const row = button(tab(), "Archive");
  row.focus();
  expect(document.activeElement).toBe(row);
  await draw(<Shell />);
  expect(column().contains(row)).toBe(true);
  expect(document.activeElement).toBe(row);
  expect(tab().querySelector("[data-detail]")?.textContent).toBe("Archive");
});

test("a page without a Split reads whole in its tab; the column names it", async () => {
  await draw(<Shell view={<p data-whole>Everything</p>} />);
  expect(tab().querySelector("[data-whole]")).not.toBeNull();
  expect(column().querySelector("[data-whole]")).toBeNull();
  expect(column().querySelector("h2")?.textContent).toBe("Notes");
});

test("touching or writing in a hosted page reaches its tab", async () => {
  let touched = 0;
  let written = 0;
  await draw(
    <Touched.Provider value={() => touched++}>
      <Written.Provider value={() => written++}>
        <Shell view={<input aria-label="Title" />} />
      </Written.Provider>
    </Touched.Provider>,
  );
  const field = tab().querySelector("input")!;
  await act(async () => {
    field.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    field.dispatchEvent(new InputEvent("input", { bubbles: true }));
  });
  expect(touched).toBe(1);
  expect(written).toBe(1);
});

test("of two tabs on one page, the last touched shows it", async () => {
  await draw(
    <PageHost
      pages={[{ section: NOTES, title: "Notes", view: <Notes /> }]}
      columned={() => true}
    >
      <section aria-label="Left">
        <PagePlace section={NOTES} />
      </section>
      <section aria-label="Right">
        <PagePlace section={NOTES} />
      </section>
    </PageHost>,
  );
  const left = document.querySelector('[aria-label="Left"] > div')!;
  const right = document.querySelector('[aria-label="Right"]')!;
  expect(right.querySelector("[data-detail]")).not.toBeNull();
  await act(async () =>
    left.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })),
  );
  expect(left.querySelector("[data-detail]")).not.toBeNull();
  expect(right.querySelector("[data-detail]")).toBeNull();
});

test("a page opened while the column shows another list draws its own list in itself", async () => {
  await draw(<Shell tab={FILES} />);
  expect(tab().querySelector('nav[aria-label="Locations"]')).not.toBeNull();
  expect(column().querySelector('nav[aria-label="Folders"]')).not.toBeNull();
  expect(column().querySelector('nav[aria-label="Locations"]')).toBeNull();
});

test("switching tabs between two pages, each list is in the column or in its page, never lost", async () => {
  await draw(<Shell />);
  await act(async () => button(column(), "Archive").click());
  // The Files tab in front, the column still on Notes.
  await draw(<Shell tab={FILES} />);
  expect(tab().querySelector('nav[aria-label="Locations"]')).not.toBeNull();
  // The column follows: Files' list moves there, and Notes keeps what was picked.
  await draw(<Shell tab={FILES} listed={FILES} />);
  expect(column().querySelector('nav[aria-label="Locations"]')).not.toBeNull();
  expect(tab().querySelector("nav")).toBeNull();
  await draw(<Shell />);
  expect(column().querySelector('nav[aria-label="Folders"]')).not.toBeNull();
  expect(tab().querySelector("[data-detail]")?.textContent).toBe("Archive");
});
