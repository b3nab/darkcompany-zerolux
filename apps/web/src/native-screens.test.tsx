import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { PlaceTitle, uiComponents } from "./native-ui";

const { Page, Section, Table, ListItem, Item, Input, TokenInput, Empty } =
  uiComponents;

test("a page says where you are, searches what it shows, and opens an inspector beside it", () => {
  const html = renderToStaticMarkup(
    <Page
      title={[{ title: "Team Drive", onPress: () => {} }, { title: "Launch" }]}
      subtitle="aspen@example.com"
      search={{
        placeholder: "Search Team Drive",
        value: "",
        onChange: () => {},
      }}
      inspector={{ title: "Logo.png", content: "PNG image", onClose: () => {} }}
    >
      rows
    </Page>,
  );
  expect(html).toContain("data-screen");
  expect(html).toMatch(/<button[^>]*>Team Drive<\/button>/);
  expect(html).toMatch(/<h1[^>]*aria-current="location"[^>]*>Launch<\/h1>/);
  expect(html).toContain('placeholder="Search Team Drive"');
  expect(html).toMatch(/<aside aria-label="Logo.png"/);
});

const columns = [
  { key: "name", title: "Name" },
  { key: "size", title: "Size", align: "end" as const },
];
const rows = [
  {
    id: "a",
    icon: "file-text",
    cells: { name: "Roadmap.pdf", size: "1.2 MB" },
  },
  { id: "b", icon: "folder", cells: { name: "Press", size: "—" } },
];

test("a table shows what is chosen and how it is sorted, or says it is empty", () => {
  const html = renderToStaticMarkup(
    <Table
      columns={columns}
      rows={rows}
      selected={["b"]}
      onSelect={() => {}}
      sort={{ key: "name" }}
      onSort={() => {}}
    />,
  );
  expect(html).toContain('aria-multiselectable="true"');
  const active = /aria-activedescendant="([^"]+)"/.exec(html)?.[1];
  const row = (id: string) =>
    html.match(/<tr [^>]+>/g)?.find((tag) => tag.includes(`data-row="${id}"`));
  expect(row("a")).toContain('aria-selected="false"');
  expect(row("b")).toContain('aria-selected="true"');
  expect(row("b")).toContain(`id="${active}"`);
  expect(html).toMatch(/<th aria-sort="ascending"/);
  expect(
    renderToStaticMarkup(
      <Table columns={columns} rows={[]} empty="No files" />,
    ),
  ).toContain("No files");
});

test("a table as icons names each by its first column", () => {
  const html = renderToStaticMarkup(
    <Table columns={columns} rows={rows} view="icons" />,
  );
  expect(html).not.toContain("<table");
  expect(html).toMatch(/data-row="a"[\s\S]*Roadmap.pdf/);
  expect(html).not.toContain("1.2 MB");
});

test("a section names its rows and holds them in a list", () => {
  const html = renderToStaticMarkup(
    <MemoryRouter>
      <Section title="Linear · Northwind">
        <ListItem
          title="Website"
          menu={[{ title: "Open", onPress: () => {} }]}
        />
      </Section>
    </MemoryRouter>,
  );
  expect(html).toMatch(/<section aria-label="Linear · Northwind"/);
  expect(html).toMatch(/<ul[^>]*><li/);
  expect(html).toContain('aria-label="Website actions"');
});

test("an open thing can cover the page: the way back names the page, which stays under it, out of reach", () => {
  const html = renderToStaticMarkup(
    <Page
      title="Inbox"
      inspector={{
        title: "2 of 7",
        cover: true,
        content: "Message body",
        onClose: () => {},
        actions: <button type="button">Archive</button>,
      }}
    >
      rows
    </Page>,
  );
  expect(html).not.toContain("<aside");
  expect(html).toMatch(/<section[^>]*aria-label="2 of 7"/);
  expect(html).toMatch(/<button[^>]*>.*<span[^>]*>Inbox<\/span><\/button>/);
  expect(html).toContain("Message body");
  // The page is still drawn, kept where it was, and nothing in it takes a press or a key.
  expect(html).toMatch(/<section inert=""[^>]*>[\s\S]*rows/);
});

test("a line row has its actions as buttons beside its menu, and a row still coming has no words", () => {
  const html = renderToStaticMarkup(
    <MemoryRouter>
      <Item
        layout="line"
        title="Birch"
        headline="Plans"
        description="See you then"
        meta="09:30"
        unread
        onPress={() => {}}
        menu={[{ title: "Flag", onPress: () => {} }]}
        actions={["Archive", "Delete", "Unread", "Snooze", "Extra"].map(
          (label) => ({ icon: "archive", label, onPress: () => {} }),
        )}
      />
      <Item layout="line" title="Cedar" loading />
    </MemoryRouter>,
  );
  // All of them, a fifth too.
  for (const label of ["Archive", "Delete", "Unread", "Snooze", "Extra"])
    expect(html).toContain(`aria-label="${label}"`);
  expect(html).toContain('aria-label="Birch actions"');
  expect(html).toContain('aria-label="Birch: Plans"');
  expect(html).not.toContain("Cedar");
  expect(html).toMatch(/<li aria-hidden="true"/);
});

test("plain fields put their label on their line, and a token field holds what ends its line", () => {
  const html = renderToStaticMarkup(
    <>
      <Input label="Subject" plain value="Plans" onChange={() => {}} />
      <Input multiline plain fill value="" onChange={() => {}} />
      <TokenInput
        label="To"
        plain
        values={["birch@example.com"]}
        onChange={() => {}}
        accessory={<button type="button">Cc</button>}
      />
    </>,
  );
  expect(html).toMatch(
    /<label[^>]*><span[^>]*>Subject<\/span><input[^>]*value="Plans"/,
  );
  expect(html).toMatch(/<textarea data-fill=""/);
  expect(html).toContain(">Cc</button>");
});

test("an empty page with an icon says so in its middle", () => {
  const html = renderToStaticMarkup(
    <Empty icon="circle-check">Nothing here</Empty>,
  );
  expect(html).toContain("<svg");
  expect(html).toContain("Nothing here");
});

test("a row says how many it holds from two on", () => {
  const html = (count: number) =>
    renderToStaticMarkup(
      <MemoryRouter>
        <Item layout="line" title="Marco Ruiz, me" count={count} />
      </MemoryRouter>,
    );
  expect(html(3)).toMatch(/Marco Ruiz, me<\/span><span[^>]*>3<\/span>/);
  expect(html(1)).not.toMatch(/me<\/span><span[^>]*>1</);
});

test("a named panel keeps search and actions without repeating its page heading", () => {
  const panel = (title: string) =>
    renderToStaticMarkup(
      <PlaceTitle.Provider value="fixture">
        <Page
          title={title}
          search={{ value: "", onChange: () => {}, placeholder: "find" }}
          actions={<button type="button" />}
        />
      </PlaceTitle.Provider>,
    );
  expect(panel("fixture")).not.toContain("<h1");
  expect(panel("fixture")).toContain('type="search"');
  expect(panel("fixture")).toContain("<button");
  expect(panel("elsewhere")).toContain("<h1");
});
