import { afterEach, expect, test } from "bun:test";
import { act } from "react";
import { useLocation } from "react-router";
import { testWindow } from "./test-window";

const browser = testWindow();
const { createRoot } = await import("react-dom/client");
const { WorkspaceRoot, useHere } = await import("./instance");
const fetched = globalThis.fetch;
const places = globalThis.location;
const went = globalThis.history;
let root: ReturnType<typeof createRoot> | undefined;
afterEach(async () => {
  await act(async () => root?.unmount());
  globalThis.fetch = fetched;
  globalThis.location = places;
  globalThis.history = went;
  document.body.replaceChildren();
});

test("back to what another workspace showed is that workspace, not an empty window", async () => {
  globalThis.location = browser.location as unknown as Location;
  globalThis.history = browser.history as unknown as History;
  const user = { id: "u", name: "Ada", email: "ada@example.test" };
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const path = new URL(input instanceof Request ? input.url : String(input))
      .pathname;
    const answer = path.endsWith("/health")
      ? {
          api_version: 2,
          capabilities: ["workspaces-v1", "instance-auth-v1"],
          instance: { id: "fixture" },
          auth: { setup_required: false },
        }
      : path.endsWith("/auth/get-session")
        ? { user }
        : path.endsWith("/auth/identity")
          ? { user, actor_id: "a", owner: true, setup_required: false }
          : {
              workspaces: ["aspen", "birch"].map((id) => ({
                id,
                name: id,
                path: `/w/${id}`,
                owner: true,
              })),
            };
    return Response.json(answer);
  }) as unknown as typeof fetch;
  let open!: (id: string) => void;
  function Shown() {
    const here = useHere()!;
    open = (id) =>
      here.open(here.workspaces.find((workspace) => workspace.id === id)!);
    return <p data-at={`${here.workspace.id}${useLocation().pathname}`} />;
  }
  const at = () => document.querySelector<HTMLElement>("[data-at]")?.dataset.at;
  const settle = () => act(async () => Bun.sleep(20));
  browser.history.replaceState(null, "", "/w/aspen/chats/one");
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root!.render(
      <WorkspaceRoot>
        <Shown />
      </WorkspaceRoot>,
    ),
  );
  await settle();
  expect(at()).toBe("aspen/chats/one");
  await act(async () => open("birch"));
  await settle();
  expect(at()).toBe("birch/");
  // As the window's own Back does.
  const back = async (path: string) => {
    browser.history.replaceState(null, "", path);
    await act(async () => {
      browser.dispatchEvent(new browser.PopStateEvent("popstate"));
    });
    await settle();
  };
  await back("/w/aspen/chats/one");
  expect(at()).toBe("aspen/chats/one");
  await back("/w/birch/org");
  expect(at()).toBe("birch/org");
});
