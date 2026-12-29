import { expect, test } from "bun:test";
import { Window } from "happy-dom";
import { renderToStaticMarkup } from "react-dom/server";
import { actionFields, usesLabels } from "@zerolux/chat";
import type { Extension, ExtensionSetting, JsonSchema } from "@zerolux/chat";
import { ActionForm } from "./ActionForm";
import { MemoryRouter } from "react-router";
import type { ExtensionCard, MarketplaceOffer } from "@zerolux/chat";
import { ExtensionsHome } from "./Extensions";
import {
  ExtensionPage,
  settingChanges,
  settingsSchema,
} from "./extension-page";
import type { Tab } from "./extension-page";
import { Offers } from "./ExtensionShelf";
import { Part } from "./extension-view";
import { lucideIcon, uiComponents } from "./native-ui";
import { PuzzleIcon } from "lucide-react";
import { uiModule } from "@zerolux/ui/host";

const schema: JsonSchema = {
  type: "object",
  required: ["title"],
  properties: {
    title: { type: "string", description: "What the task is" },
    token: { type: "string", format: "password" },
    done: { type: "boolean", default: true },
    state: { enum: ["open", "closed"] },
    tags: { type: "array", items: { enum: ["bug", "idea"] } },
    names: { type: "array", items: { type: "string" } },
    meta: { type: "object", properties: { count: { type: "integer" } } },
    raw: {},
  },
};

const form = (value?: Record<string, unknown>) =>
  renderToStaticMarkup(
    <ActionForm
      schema={schema}
      value={value}
      submit="Create task"
      busy={false}
      run={() => {}}
    />,
  );

test("an action's form draws each field as its kind asks", () => {
  const html = form();
  expect(html).toContain("What the task is");
  expect(html).toContain('type="password"');
  expect(html).toContain('<option data-slot="native-select-option"');
  expect(html).toContain(">closed</option>");
  expect(html).toContain('inputMode="numeric"');
  expect(html).toContain("<legend");
  expect(html).toContain("font-mono");
  expect(html).toContain(">Create task</button>");
});

test("an action's form starts from an earlier input, else from its defaults", () => {
  const html = form({ tags: ["idea"], title: "Draft" });
  expect(html).toContain('value="Draft"');
  // The default turns the switch on; "idea" is the one tag chosen.
  expect(html.match(/aria-checked="true"/g)).toHaveLength(2);
  expect(html).toMatch(/aria-checked="true"[^]*?>idea</);
});

const extension = (over: Partial<Extension>): Extension => ({
  id: "aspen.tasks",
  name: "Tasks",
  version: "1.0.0",
  publisher: "aspen",
  description: "Tasks for people and agents",
  source: "/home/owner/extensions/tasks",
  dev: false,
  enabled: true,
  running: true,
  error: null,
  dependencies: {},
  parts: ["process"],
  settings: [],
  contributes: {
    actions: [
      {
        name: "create",
        title: "Create task",
        description: "A new task",
        input: schema,
        output: null,
        effects: "write",
      },
    ],
    points: [],
    implements: [],
    events: [],
    subscribes: [],
    triggers: [],
  },
  installed_at: 0,
  updated_at: 0,
  ...over,
});

const offerOf = (over: Partial<MarketplaceOffer>): MarketplaceOffer => ({
  index: "https://192.0.2.1/index.json",
  id: "aspen.tasks",
  name: "Tasks",
  publisher: "aspen",
  description: "Tasks for people and agents",
  version: "1.1.0",
  installed: null,
  ...over,
});

const document = new Window().document;
function contents(html: string) {
  const template = document.createElement("template");
  template.innerHTML = html;
  return template.content;
}

const home = (
  extensions: Extension[],
  owns: boolean,
  offers: MarketplaceOffer[] = [],
) =>
  renderToStaticMarkup(
    <MemoryRouter>
      <ExtensionsHome
        extensions={extensions}
        marketplace={{ offers, marketplaces: [], errors: [] }}
        error=""
        proposerOf={(one) => (one.proposed_by === "a-cedar" ? "cedar" : "")}
        owns={owns}
        busy={false}
        act={() => {}}
        consent={() => {}}
      />
    </MemoryRouter>,
  );

const page = (
  id: string,
  extensions: Extension[],
  owns: boolean,
  tab: Tab = "overview",
  offers: MarketplaceOffer[] = [],
) =>
  renderToStaticMarkup(
    <MemoryRouter>
      <ExtensionPage
        id={id}
        extensions={extensions}
        marketplace={{ offers, marketplaces: [], errors: [] }}
        owns={owns}
        busy={false}
        perform={async () => true}
        consent={() => {}}
        tab={tab}
      />
    </MemoryRouter>,
  );

test("installed extensions open their own pages, with updates and switches for the owner", () => {
  const extensions = [
    extension({}),
    extension({
      id: "birch.notes",
      name: "Notes",
      enabled: false,
      running: false,
      error: "fixture-42",
    }),
    extension({ id: "cedar.draft", name: "Draft", dev: true }),
  ];
  for (const owns of [false, true]) {
    const body = contents(
      home(extensions, owns, [offerOf({ installed: "1.0.0" })]),
    );
    for (const one of extensions) {
      const row = body
        .querySelector(`a[href="/extensions/${one.id}"]`)!
        .closest("li")!;
      const toggle = row.querySelector('[role="switch"]')!;
      expect(toggle.getAttribute("aria-checked")).toBe(String(one.enabled));
      expect(toggle.hasAttribute("data-disabled")).toBe(!owns);
      expect(!!row.querySelector('button:not([role="switch"])')).toBe(
        owns && one.id === "aspen.tasks",
      );
      if (one.error) expect(row.textContent).toContain(one.error);
      expect(!!row.querySelector('a[href="/extensions/yours"]')).toBe(one.dev);
    }
  }
});

test("an extension's page shows what it can do, its actions running only while it is enabled", () => {
  const extensions = [
    extension({ dependencies: { "birch.notes": ">=1.0" } }),
    extension({ id: "birch.notes", name: "Notes", enabled: false }),
  ];
  const html = page("aspen.tasks", extensions, false, "access");
  expect(html).toContain("Create task");
  expect(html).toContain(">write<");
  expect(html).toContain("birch.notes &gt;=1.0");
  expect(page("birch.notes", extensions, false, "access")).toMatch(
    /<button[^>]*disabled=""[^>]*>/,
  );
});

test("an extension's page says what the extension asks of the kernel, before it is installed or enabled", () => {
  const asks = usesLabels["sessions.run"]!.replaceAll("'", "&#x27;");
  const installed = page(
    "aspen.tasks",
    [extension({ enabled: false, uses: ["sessions.run", "aspen.unknown"] })],
    true,
    "access",
  );
  expect(installed).toContain(asks);
  // One the app has no words for is named as the extension names it.
  expect(installed).toContain("aspen.unknown");
  // Only offered, its index says it.
  expect(
    page("aspen.tasks", [], true, "access", [
      offerOf({ uses: ["sessions.run"] }),
    ]),
  ).toContain(asks);
  expect(page("aspen.tasks", [extension({})], true, "access")).not.toContain(
    asks,
  );
});

test("an extension's page offers the owner its update, or its install when it is only offered", () => {
  const offered = page("aspen.tasks", [], true, "overview", [offerOf({})]);
  expect(offered).toContain('href="/extensions/marketplace"');
  expect(offered).toContain("192.0.2.1");
});

test("an extension's settings are in its page", () => {
  const html = page(
    "aspen.tasks",
    [
      extension({
        settings: [
          {
            key: "token",
            type: "secret",
            label: "Token",
            description: "",
            value: null,
            set: true,
          },
        ],
      }),
    ],
    true,
    "settings",
  );
  expect(html).toContain("Token");
});

test("settings saved: an emptied one is cleared, an empty secret kept", () => {
  const settings: ExtensionSetting[] = [
    {
      key: "url",
      type: "text",
      label: "URL",
      description: "",
      value: "x",
      set: true,
    },
    {
      key: "token",
      type: "secret",
      label: "Token",
      description: "",
      value: null,
      set: true,
    },
    {
      key: "key",
      type: "secret",
      label: "Key",
      description: "",
      value: null,
      set: false,
    },
  ];
  expect(settingChanges(settings, { key: "k-1" })).toEqual({
    url: null,
    key: "k-1",
  });
});

test("a choice setting offers its values by their labels", () => {
  const [field] = actionFields(
    settingsSchema([
      {
        key: "model",
        type: "choice",
        label: "Model",
        description: "",
        value: "fast",
        set: true,
        options: [
          { value: "fast", label: "Fast and small" },
          { value: "best", label: "Slow and accurate" },
        ],
      },
    ]),
  );
  expect(field?.kind).toBe("choice");
  expect(field?.options).toEqual(["Fast and small", "Slow and accurate"]);
});

test("a described view draws its parts; only items with an action run one, none while busy", () => {
  const view = (busy: boolean) =>
    renderToStaticMarkup(
      <Part
        node={{
          type: "stack",
          direction: "column",
          children: [
            { type: "heading", text: "Board" },
            {
              type: "list",
              items: [
                {
                  title: "Plant",
                  action: { name: "done", input: { id: "1" } },
                },
                { title: "Water", badge: "Done" },
              ],
            },
            {
              type: "button",
              title: "Clear",
              tone: "danger",
              confirm: "Clear the board?",
              action: { name: "clear", input: {} },
            },
            { type: "form", action: "add", submit: "Add", values: {} },
          ],
        }}
        run={() => {}}
        busy={busy}
        form={(node) => <form data-action={node.action} />}
      />,
    );
  expect(view(false).match(/<button/g)).toHaveLength(2);
  expect(view(true).match(/<button[^>]*disabled=""/g)).toHaveLength(2);
  // A button that asks first asks only once pressed.
  expect(view(false)).not.toContain("Clear the board?");
  expect(view(false)).toContain('data-action="add"');
});

test("the marketplace offers installs and updates only to the owner and reports failures on their source", () => {
  const failed = "https://192.0.2.2/index.json";
  const offers = (owns: boolean, source = "") =>
    contents(
      renderToStaticMarkup(
        <MemoryRouter initialEntries={[`/extensions/marketplace${source}`]}>
          <Offers
            extensions={[]}
            marketplace={{
              offers: [
                offerOf({ id: "aspen.notes", name: "Notes" }),
                offerOf({
                  id: "aspen.clock",
                  name: "Clock",
                  installed: "1.0.0",
                }),
                offerOf({ id: "aspen.maps", name: "Maps", installed: "1.1.0" }),
                offerOf({
                  id: "aspen.trail",
                  name: "Trail",
                  installed: "1.1.0",
                  current: false,
                }),
              ],
              marketplaces: [
                { index: "https://192.0.2.1/index.json", name: "Aspen market" },
              ],
              errors: [
                {
                  index: failed,
                  error: "fixture-42",
                },
              ],
            }}
            error=""
            owns={owns}
            consent={() => {}}
          />
        </MemoryRouter>,
      ),
    );
  for (const owns of [false, true]) {
    const all = offers(owns);
    expect(all.querySelector('[role="alert"]')).toBeNull();
    const rows = [...all.querySelectorAll("li")];
    expect(
      rows.map((one) => one.querySelector("a")?.getAttribute("href")),
    ).toEqual(
      ["clock", "trail", "notes", "maps"].map(
        (id) => `/extensions/aspen.${id}`,
      ),
    );
    expect(rows.map((one) => !!one.querySelector("button"))).toEqual([
      owns,
      owns,
      owns,
      false,
    ]);
    const broken = offers(owns, `?from=${encodeURIComponent(failed)}`);
    expect(broken.querySelector('[role="alert"]')?.textContent).toBe(
      "fixture-42",
    );
    expect(broken.querySelectorAll("li")).toHaveLength(0);
  }
});

test("the web gives every component a native view uses, and draws only images the view carries", () => {
  expect(() => uiModule(uiComponents)).not.toThrow();
  const Image = uiComponents.Image;
  const image = (src: string) =>
    renderToStaticMarkup(<Image src={src} alt="aspen" />);
  expect(image("data:image/png;base64,AAAA")).toContain("<img");
  expect(image("https://192.0.2.1/aspen.png")).toBe("");
});

const cardOf = (over: Partial<ExtensionCard> = {}): ExtensionCard => ({
  summary: "",
  categories: ["knowledge"],
  keywords: ["notes", "markdown"],
  license: "MIT",
  links: { homepage: "https://192.0.2.1/notes", issues: null },
  icon: null,
  icon_dark: null,
  media: [],
  readme: null,
  changelog: null,
  ...over,
});

test("an extension's page shows its card: categories, licence, keywords and links", () => {
  const html = renderToStaticMarkup(
    <MemoryRouter>
      <ExtensionPage
        id="aspen.notes"
        extensions={[]}
        marketplace={{
          offers: [
            offerOf({ id: "aspen.notes", name: "Notes", card: cardOf() }),
          ],
          marketplaces: [],
          errors: [],
        }}
        owns
        busy={false}
        perform={async () => true}
        consent={() => {}}
      />
    </MemoryRouter>,
  );
  expect(html).toContain("MIT");
  expect(html).toContain("markdown");
  expect(html).toMatch(/href="https:\/\/192.0.2.1\/notes"/);
});

test("the marketplace filters offers by the selected category", () => {
  const html = renderToStaticMarkup(
    <MemoryRouter initialEntries={["/extensions/marketplace?for=knowledge"]}>
      <Offers
        extensions={[]}
        marketplace={{
          offers: [
            offerOf({ id: "aspen.notes", name: "Notes", card: cardOf() }),
            offerOf({
              id: "aspen.drive",
              name: "Drive",
              card: cardOf({ categories: ["files-storage"] }),
            }),
          ],
          marketplaces: [],
          errors: [],
        }}
        error=""
        owns
        consent={() => {}}
      />
    </MemoryRouter>,
  );
  const body = contents(html);
  expect(body.querySelectorAll("button[aria-pressed]")).toHaveLength(3);
  expect(body.querySelectorAll('button[aria-pressed="true"]')).toHaveLength(1);
  expect(
    [...body.querySelectorAll("li a")].map((link) => link.getAttribute("href")),
  ).toEqual(["/extensions/aspen.notes"]);
});

test("a view's icons are Lucide's by name, renamed ones too; an unknown one is a puzzle", () => {
  expect(lucideIcon("file-text")).not.toBe(PuzzleIcon);
  expect(lucideIcon("file-video")).not.toBe(PuzzleIcon);
  expect(lucideIcon("no-such-icon")).toBe(PuzzleIcon);
});
