import { afterEach, expect, test } from "bun:test";
import { act } from "react";
import type { Extension, Marketplace } from "@zerolux/chat";
import { testWindow } from "./test-window";

testWindow();
const { createRoot } = await import("react-dom/client");
const { MemoryRouter } = await import("react-router");
const { setKernelFetch } = await import("@zerolux/chat");
const { Shelf, Offers } = await import("./ExtensionShelf");
const { ExtensionsHome } = await import("./Extensions");

const local = "file:///C:/Work%20Files/index.json";
const remote = "https://birch.test/index.json?a=1&b=2";
const failed = "https://cedar.test/index.json";
const marketplace: Marketplace = {
  marketplaces: [{ index: local, name: "Aspen" }],
  offers: [local, remote].map((index, i) => ({
    index,
    id: "task." + i,
    name: "Task " + i,
    description: "",
    version: "1.0",
    publisher: "Fixture",
    installed: null,
  })),
  errors: [{ index: failed, error: "fixture-42" }],
};
let root: ReturnType<typeof createRoot>;
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  setKernelFetch();
});

async function mount(owns: boolean) {
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={["/extensions/marketplace"]}>
        <Shelf extensions={[]} marketplace={marketplace} owns={owns}>
          <Offers
            extensions={[]}
            marketplace={marketplace}
            owns={owns}
            error=""
            consent={() => {}}
          />
        </Shelf>
      </MemoryRouter>,
    ),
  );
}
const active = () =>
  document.querySelector<HTMLAnchorElement>("nav a[data-on]")!;
const list = () =>
  Array.from(
    document.querySelectorAll<HTMLAnchorElement>("li a"),
    (a) => a.pathname,
  );

async function find(value: string) {
  const input = document.querySelector("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

test("the shelf finds installed and proposed extensions by id", async () => {
  const extensions = marketplace.offers.map(
    (offer, i) =>
      ({
        ...offer,
        enabled: !i,
        proposed_by: i ? "agent" : null,
        parts: [],
      }) as unknown as Extension,
  );
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root.render(
      <MemoryRouter>
        <ExtensionsHome
          extensions={extensions}
          error=""
          proposerOf={() => "agent"}
          owns={false}
          busy={false}
          act={() => {}}
          consent={() => {}}
        />
      </MemoryRouter>,
    ),
  );
  await find(" TASK.0 ");
  expect(list()).toEqual(["/extensions/task.0"]);
  await find("task.1");
  expect(list()).toEqual(["/extensions/task.1"]);
});

test("marketplace id search respects the selected source", async () => {
  setKernelFetch(async () =>
    Response.json({ marketplaces: [], administers: false }),
  );
  await mount(false);
  await find(" TASK.1 ");
  expect(list()).toEqual(["/extensions/task.1"]);
  await act(async () =>
    document.querySelector<HTMLAnchorElement>("nav a[title]")!.click(),
  );
  expect(list()).toEqual([]);
  await find("task.0");
  expect(list()).toEqual(["/extensions/task.0"]);
});

test("the shelf lists each source once, filters by its whole address and distinguishes failed sources", async () => {
  setKernelFetch(async () =>
    Response.json({ marketplaces: [], administers: false }),
  );
  await mount(false);
  const links = [
    ...document.querySelectorAll<HTMLAnchorElement>("nav a[title]"),
  ];
  expect(links.map((a) => a.title)).toEqual([local, remote, failed]);
  expect(document.querySelector("nav button")).toBeNull();
  const all = active();
  expect(list()).toHaveLength(2);
  for (const [i, link] of links.entries()) {
    await act(async () => link.click());
    expect(active()).toBe(link);
    expect(new URL(link.href).searchParams.get("from")).toBe(link.title);
    expect(list()).toEqual(i === 2 ? [] : ["/extensions/task." + i]);
    expect(!!document.querySelector("[role=alert]")).toBe(i === 2);
  }
  await act(async () => all.click());
  expect(active()).toBe(all);
  expect(list()).toHaveLength(2);
});

test("adding a source keeps its address after refusal and opens the returned source on success", async () => {
  const requests: unknown[] = [];
  setKernelFetch(async (url, init) => {
    if (!url.endsWith("/marketplaces"))
      return new Response(null, { status: 404 });
    if (init?.method === "POST") {
      requests.push(JSON.parse(String(init.body)));
      return requests.length === 1
        ? Response.json({ error: "fixture-43" }, { status: 400 })
        : Response.json({ marketplace: { url: remote } });
    }
    return Response.json({ marketplaces: [], administers: true });
  });
  await mount(true);
  await act(async () =>
    document.querySelector<HTMLButtonElement>("nav button")!.click(),
  );
  const input = document.querySelector<HTMLInputElement>(
    "form input[type=url]",
  )!;
  const button = document.querySelector<HTMLButtonElement>(
    "form button[type=submit]",
  )!;
  expect(button.disabled).toBe(true);
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(input, remote);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(button.disabled).toBe(false);
  await act(async () => button.click());
  expect(document.querySelector("form [role=alert]")).not.toBeNull();
  expect(input.value).toBe(remote);
  await act(async () => button.click());
  expect(requests).toEqual([{ url: remote }, { url: remote }]);
  expect(active().title).toBe(remote);
  expect(list()).toEqual(["/extensions/task.1"]);
});
