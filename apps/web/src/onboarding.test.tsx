import { expect, test } from "bun:test";
import { Window } from "happy-dom";
import { kernelUrl, setKernelUrl } from "@zerolux/chat";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { App } from "./App";
import { OwnerOnboarding, ownerNameError } from "./OwnerOnboarding";
import { activeActors } from "./api";
import type { Actor, Workspace } from "./api";

/** Renders the app as it looks at an address. */
const at = (path: string, app: ReactNode) =>
  renderToStaticMarkup(
    <MemoryRouter initialEntries={[path]}>{app}</MemoryRouter>,
  );

const owner: Actor = {
  id: "6508aada-96ec-491d-b6ec-6c43a3ad6235",
  name: "Local owner",
  kind: "human",
  owner_id: null,
  invited_by: null,
  harness: null,
  model: null,
  effort: null,
  permission_mode: null,
  approval_policy: null,
  sandbox: null,
  created_at: 0,
  archived: false,
};
const placeholder: Actor = {
  id: "local-agent",
  name: "Local agent",
  kind: "agent",
  owner_id: owner.id,
  invited_by: null,
  harness: null,
  model: null,
  effort: null,
  permission_mode: null,
  approval_policy: null,
  sandbox: null,
  created_at: 0,
  archived: true,
};
const pi: Actor = {
  id: "pi-actor",
  name: "My pi",
  kind: "agent",
  owner_id: owner.id,
  invited_by: null,
  harness: "pi",
  model: null,
  effort: null,
  permission_mode: null,
  approval_policy: null,
  sandbox: null,
  created_at: 0,
  archived: false,
};
const initial: Workspace = {
  workspace: {
    id: "workspace",
    name: "Workspace",
    created_at: 0,
  },
  actors: [owner],
  onboarding_required: true,
};

test("name validation rejects empty/default/control values without excluding international or long names", () => {
  for (const name of [
    "",
    "  ",
    "\t\n\u2003",
    "Local owner",
    " LOCAL OWNER ",
    "Ada\nInjected",
  ]) {
    expect(ownerNameError(name)).toBeString();
  }
  for (const name of [
    "Ada",
    " Élodie 李 ",
    "O'Connor",
    "李",
    "x".repeat(2000),
    "😀".repeat(500),
  ])
    expect(ownerNameError(name)).toBeUndefined();
});

test("first-run UI requires a blank, named input before agent hiring", () => {
  const html = at("/", <App initialWorkspace={initial} />);
  expect(html).toContain('autoComplete="name"');
  expect(html).toContain('name="name"');
  expect(html).toContain('value=""');
  expect(html).toContain("disabled");
  expect(html).not.toContain("Local owner");
  expect(html).not.toContain("Local agent");
});

test("saving the owner name reveals an empty team, not an implicitly selected placeholder", () => {
  const html = at(
    "/org",
    <App
      initialWorkspace={{
        ...initial,
        onboarding_required: false,
        actors: [{ ...owner, name: "Ada Lovelace" }],
      }}
    />,
  );
  expect(html).toContain("Ada Lovelace");
  expect(html).not.toContain("Local owner");
  expect(html).not.toContain("Local agent");
});

test("retired agents are absent from the roster", () => {
  expect(activeActors([owner, placeholder, pi])).toEqual([owner, pi]);
  const html = at(
    "/org",
    <App
      initialWorkspace={{
        ...initial,
        onboarding_required: false,
        actors: [{ ...owner, name: "Ada" }, placeholder, pi],
      }}
    />,
  );
  expect(html).not.toContain("Local agent");
  expect(html).toContain("My pi");
});

test("desktop welcome can return to workspaces without completing onboarding, even while saving", () => {
  for (const busy of [false, true]) {
    const html = renderToStaticMarkup(
      <OwnerOnboarding
        back="zerolux://workspaces"
        busy={busy}
        save={async () => true}
      />,
    );
    expect(html).toMatch(/<a[^>]*href="zerolux:\/\/workspaces"[^>]*>/);
    expect(html.indexOf('href="zerolux://workspaces"')).toBeLessThan(
      html.indexOf("<form"),
    );
  }
  const alone = renderToStaticMarkup(
    <OwnerOnboarding back={null} busy={false} save={async () => true} />,
  );
  expect(alone).not.toContain("<a");
});

test("onboarding saving state disables duplicate submissions", () => {
  const html = renderToStaticMarkup(
    <OwnerOnboarding busy save={async () => true} />,
  );
  expect(html).toMatch(/<input[^>]*disabled=""/);
});

const active = (
  <App
    initialWorkspace={{
      ...initial,
      onboarding_required: false,
      actors: [{ ...owner, name: "Ada" }],
    }}
    initialHealth={{
      version: "fixture",
      capabilities: ["chat-v1", "meetings-v1"],
    }}
  />
);

test("deep links wait for the data they need before offering an empty state", () => {
  const before = kernelUrl();
  // This workspace has no cached responses from a previous screen.
  setKernelUrl("https://pending.example.test");
  const template = new Window().document.createElement("template");
  try {
    for (const path of [
      "/chats/new",
      "/chats/a",
      "/console/a",
      "/console/native/b",
      "/approvals",
      "/meetings",
      "/extensions",
      "/extensions/marketplace",
      "/extensions/aspen.tasks",
    ]) {
      template.innerHTML = at(path, active);
      const panel = template.content.querySelector('[role="tabpanel"]')!;
      expect(panel.querySelector('[role="status"]'), path).not.toBeNull();
      if (path !== "/meetings")
        expect(panel.querySelector("form"), path).toBeNull();
    }
  } finally {
    setKernelUrl(before);
  }
});

test("the rail opens home, people and extensions at their own addresses", () => {
  for (const path of ["/", "/org", "/extensions"]) {
    const html = at(path, active);
    const links = [...html.matchAll(/<a [^>]+>/g)].map(([link]) => link);
    expect(
      links.some(
        (link) =>
          link.includes('href="' + path + '"') &&
          link.includes('aria-current="page"'),
      ),
    ).toBe(true);
    expect(html).not.toContain('href="/team');
  }
});

test("a kernel without chat-v1 does not fall back to removed project controls", () => {
  const workspace = {
    ...initial,
    onboarding_required: false,
    actors: [{ ...owner, name: "Ada" }],
  };
  const older = at(
    "/",
    <App
      initialWorkspace={workspace}
      initialHealth={{
        version: "0.1.0",
        capabilities: ["owner-onboarding-v1"],
      }}
    />,
  );
  expect(older).not.toContain('role="tabpanel"');
  expect(older).not.toContain('href="/projects');
  const current = at(
    "/chats",
    <App
      initialWorkspace={workspace}
      initialHealth={{
        version: "0.0.1-dev",
        capabilities: ["owner-onboarding-v1", "chat-v1", "auth-v1"],
      }}
    />,
  );
  expect(current).toContain('role="tabpanel"');
  expect(current).toMatch(/<footer[^]*?data-tone=[^]*?>0\.0\.1-dev</);
});

/** Base UI buttons default to type="button"; forms need an explicit submit. */
const submits = (html: string) => [
  ...html.matchAll(/<button[^>]*type="submit"[^>]*>/g),
];

test("forms are sent by their own submit button", () => {
  expect(
    submits(
      renderToStaticMarkup(
        <OwnerOnboarding busy={false} save={async () => true} />,
      ),
    ),
  ).toHaveLength(1);
});
