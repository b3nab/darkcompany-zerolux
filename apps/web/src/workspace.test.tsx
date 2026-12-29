import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { WorkspaceSettings } from "./components/workspace-settings";

const workspace = {
  id: "workspace",
  name: "Research studio",
  created_at: Date.UTC(2026, 0, 2, 12),
};

test("workspace settings edit only the name and keep creation metadata read-only", () => {
  const html = renderToStaticMarkup(
    <WorkspaceSettings
      workspace={workspace}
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
      workspace={workspace}
      busy
      error="The kernel is unavailable"
      save={async () => {}}
    />,
  );
  expect(html).toContain('role="alert"');
  expect(html).toMatch(/<input\b[^>]*\sdisabled=""/);
  expect(html).toMatch(/<button\b[^>]*\sdisabled=""/);
});
