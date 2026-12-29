import { afterEach, expect, test } from "bun:test";
import { act, useState, type ReactNode } from "react";
import type { Chat } from "@zerolux/chat";
import { testWindow } from "./test-window";

testWindow();
const { createRoot } = await import("react-dom/client");
const { MemoryRouter } = await import("react-router");
const { Search } = await import("./Search");
const { MoreMenu, WithMenu } = await import("./native-menus");
const { PreviewCard, PreviewCardTrigger } =
  await import("./components/ui/preview-card");
const { Dialog, DialogContent, DialogTitle } =
  await import("./components/ui/dialog");
const { Table } = await import("./native-table");
const { AnchoredPopover } = await import("./native-popover");
const { ModelSelect } = await import("./components/model-select");
let root: ReturnType<typeof createRoot>;

afterEach(async () => {
  await act(async () => root?.unmount());
  document.body.replaceChildren();
});

async function mount(ui: ReactNode) {
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(ui));
}

// Base UI applies focus on the next animation frame.
async function frame() {
  await act(async () => {
    await new Promise((resolve) => requestAnimationFrame(resolve));
  });
}

async function open(button: HTMLButtonElement) {
  button.focus();
  await act(async () => button.click());
  await frame();
}

async function press(key: string, shiftKey = false) {
  await act(async () => {
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", {
        key,
        shiftKey,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await frame();
}

function MenuAndDialog() {
  const [open, setOpen] = useState(false);
  const entries = [{ title: "Configure", onPress: () => setOpen(true) }];
  return (
    <>
      <button id="before" onClick={() => setOpen(true)}>
        Direct
      </button>
      <MoreMenu label="Options" entries={entries} />
      <PreviewCard>
        <WithMenu
          entries={entries}
          render={<PreviewCardTrigger render={<button id="row" />} />}
        >
          Row
        </WithMenu>
      </PreviewCard>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogTitle>Configuration</DialogTitle>
          <input autoFocus />
          <ModelSelect
            value=""
            models={[]}
            onChange={() => {}}
            onOpen={() => {}}
          />
        </DialogContent>
      </Dialog>
    </>
  );
}

test("a menu handing off to a dialog returns to the original button", async () => {
  await mount(<MenuAndDialog />);
  const opener = document.querySelector<HTMLButtonElement>(
    "[data-slot=dropdown-menu-trigger]",
  )!;
  opener.focus();
  await press("ArrowDown");
  expect(document.activeElement?.getAttribute("role")).toBe("menuitem");
  await press("Enter");
  expect(document.activeElement === document.querySelector("input")).toBe(true);
  await press("Escape");
  expect(document.activeElement === opener).toBe(true);
});

test("a context menu returns to its row", async () => {
  await mount(<MenuAndDialog />);
  const row = document.querySelector<HTMLButtonElement>("#row")!;
  await act(async () => row.focus());
  await press("F10", true);
  await press("ArrowDown");
  expect(document.activeElement?.getAttribute("role")).toBe("menuitem");
  await press("Escape");
  expect(document.activeElement === row).toBe(true);
});

test("search focuses its query and returns to the opener", async () => {
  const chat = {
    known: true,
    sessions: [],
    conversations: [],
  } as unknown as Chat;
  function Fixture() {
    const [open, setOpen] = useState(false);
    return (
      <MemoryRouter>
        <button onClick={() => setOpen(true)}>Open</button>
        <Search
          open={open}
          setOpen={setOpen}
          chat={chat}
          actors={[]}
          natives={[]}
          places={[]}
        />
      </MemoryRouter>
    );
  }
  await mount(<Fixture />);
  const opener = document.querySelector("button")!;
  await open(opener);
  const query = document.querySelector("[cmdk-input]")!;
  expect(document.activeElement === query).toBe(true);
  const dialog = query.closest("[role=dialog]")!;
  expect(
    dialog.contains(
      document.getElementById(dialog.getAttribute("aria-labelledby")!),
    ),
  ).toBe(true);
  await press("Escape");
  expect(document.activeElement === opener).toBe(true);
});

test("Escape unwinds the model popup and the dialog with an autofocus field", async () => {
  await mount(<MenuAndDialog />);
  const opener = document.querySelector<HTMLButtonElement>("#before")!;
  await open(opener);
  expect(document.activeElement === document.querySelector("input")).toBe(true);
  const button = document.querySelector<HTMLButtonElement>(
    "[data-slot=popover-trigger]",
  )!;
  await open(button);
  expect(
    document.activeElement === document.querySelector("[cmdk-input]"),
  ).toBe(true);
  await press("Escape");
  expect(document.activeElement === button).toBe(true);
  await press("Escape");
  expect(document.activeElement === opener).toBe(true);
});

test("the keyboard opens the active row even when a grid has no selection model", async () => {
  const opened: string[] = [];
  await mount(
    <Table
      columns={[{ key: "item", title: "Item" }]}
      rows={["a", "b"].map((id) => ({
        id,
        cells: { item: id },
        onOpen: () => opened.push(id),
      }))}
      onSort={() => {}}
    />,
  );
  const grid = document.querySelector<HTMLElement>("[role=grid]")!;
  grid.focus();
  await press("ArrowDown");
  await press("ArrowDown");
  const row = document.getElementById(
    grid.getAttribute("aria-activedescendant")!,
  );
  expect(row?.getAttribute("data-row")).toBe("b");
  await press("Enter");
  grid
    .querySelector("th button")!
    .dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
  expect(opened).toEqual(["b"]);
});

test("a grid's current selection keeps its menu keys and focus", async () => {
  const selections: string[][] = [];
  let applied = false;
  await mount(
    <Table
      columns={[{ key: "item", title: "Item" }]}
      rows={[
        { id: "a", cells: { item: "A" } },
        {
          id: "b",
          cells: { item: "B" },
          menu: [
            {
              title: "Apply",
              onPress: () => {
                applied = true;
              },
            },
          ],
        },
      ]}
      selected={["b"]}
      onSelect={(ids) => selections.push(ids)}
    />,
  );
  const grid = document.querySelector<HTMLElement>("[role=grid]")!;
  grid.focus();
  await press("ContextMenu");
  await press("ArrowDown");
  await press("Escape");
  expect(document.activeElement === grid).toBe(true);
  expect(selections).toEqual([]);
  await press("ContextMenu");
  await press("ArrowDown");
  await press("Enter");
  expect(applied).toBe(true);
  expect(document.activeElement === grid).toBe(true);
});

test("a quick entry popover returns to the opener", async () => {
  function Fixture() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button onClick={() => setOpen(true)}>Open</button>
        <AnchoredPopover
          open={open}
          onClose={() => setOpen(false)}
          title="Entry"
        >
          <input autoFocus />
        </AnchoredPopover>
      </>
    );
  }
  await mount(<Fixture />);
  const opener = document.querySelector("button")!;
  await open(opener);
  expect(document.activeElement === document.querySelector("input")).toBe(true);
  await press("Escape");
  expect(document.activeElement === opener).toBe(true);
});

test("a submenu returns to its parent item before dismissing the menu", async () => {
  await mount(
    <MoreMenu
      label="Options"
      entries={[
        { title: "Group", items: [{ title: "One", onPress: () => {} }] },
      ]}
    />,
  );
  const opener = document.querySelector("button")!;
  opener.focus();
  await press("ArrowDown");
  const parent = document.activeElement;
  await press("ArrowRight");
  expect(document.querySelectorAll("[role=menu]").length).toBe(2);
  expect(document.activeElement !== parent).toBe(true);
  await press("ArrowLeft");
  expect(document.activeElement === parent).toBe(true);
  await press("Escape");
  expect(document.activeElement === opener).toBe(true);
});
