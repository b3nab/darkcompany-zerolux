import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import type { Workspace } from "@zerolux/chat";
import { App } from "./App";
import { WorkspaceSettings } from "./components/workspace-settings";

const created_at = Date.UTC(2026, 0, 2, 12);
const company: Workspace = {
  workspace: {
    id: "workspace",
    name: "Research studio",
    created_at,
  },
  actors: [
    {
      id: "owner",
      name: "Owner",
      kind: "human",
      owner_id: null,
      invited_by: null,
      harness: null,
      model: null,
      effort: null,
      permission_mode: null,
      approval_policy: null,
      sandbox: null,
      archived: false,
      created_at,
    },
    {
      id: "aspen",
      name: "aspen",
      kind: "agent",
      owner_id: "owner",
      invited_by: null,
      harness: "pi",
      model: null,
      effort: null,
      permission_mode: null,
      approval_policy: null,
      sandbox: null,
      archived: false,
      created_at,
    },
  ],
  onboarding_required: false,
};
const render = (workspace: Workspace, actor = "owner") =>
  renderToStaticMarkup(
    <MemoryRouter initialEntries={[`/org?actor=${actor}`]}>
      <App initialWorkspace={workspace} />
    </MemoryRouter>,
  );

test("workspace settings edit only the name and keep creation metadata read-only", () => {
  const html = renderToStaticMarkup(
    <WorkspaceSettings
      workspace={company.workspace}
      busy={false}
      error=""
      save={async () => {}}
    />,
  );
  expect(html).toContain('value="Research studio"');
  expect(html).toContain('name="name"');
  expect(html).not.toContain('name="created_at"');
});

test("workspace settings expose server errors and disable editing during a save", () => {
  const html = renderToStaticMarkup(
    <WorkspaceSettings
      workspace={company.workspace}
      busy
      error="The kernel is unavailable"
      save={async () => {}}
    />,
  );
  expect(html).toContain('role="alert"');
  expect(html).toMatch(/<input\b[^>]*\sdisabled=""/);
  expect(html).toMatch(/<button\b[^>]*\sdisabled=""/);
});
