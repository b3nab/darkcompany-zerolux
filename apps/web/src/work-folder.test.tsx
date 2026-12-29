import { afterEach, expect, test } from "bun:test";
import { act } from "react";
import { testWindow } from "./test-window";
import type { Actor, Chat, ChatSession, NewSession } from "@zerolux/chat";
import type { Host } from "@zerolux/chat";

testWindow();
const { createRoot } = await import("react-dom/client");
const { setKernelFetch } = await import("@zerolux/chat");
const { MemoryRouter } = await import("react-router");
const { NewWork } = await import("./Home");
const { last, workIn } = await import("./new-work");

let root: ReturnType<typeof createRoot> | undefined;
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
  setKernelFetch();
  last.set({ with: "claude-code", folder: "" });
});

const owner = { id: "owner", name: "Owner", kind: "human" } as unknown as Actor;
const host = (id: string, more: Partial<Host>) =>
  ({
    id,
    name: id,
    here: false,
    joined: true,
    online: true,
    open: false,
    person_id: owner.id,
    ...more,
  }) as unknown as Host;
const session = (
  id: string,
  workspace: string,
  on: string | null,
  at: number,
) =>
  ({
    id,
    workspace,
    host_id: on,
    harness: "pi",
    created_at: at,
    output_at: at,
  }) as unknown as ChatSession;

async function box(hosts: Host[], sessions: ChatSession[]) {
  const started: NewSession[] = [];
  const chat = {
    sessions,
    conversations: [],
    createSession: async (start: NewSession) => {
      started.push(start);
      return { session: { id: "made" } };
    },
    input: async () => {},
  } as unknown as Chat;
  setKernelFetch(async () => Response.json({ models: [] }));
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root!.render(
      <MemoryRouter>
        <NewWork
          chat={chat}
          actors={[owner]}
          hosts={hosts}
          owner={owner}
          owns={false}
          busy={false}
          perform={async (work) => {
            await work();
            return true;
          }}
        />
      </MemoryRouter>,
    ),
  );
  const send = async () => {
    const field = document.querySelector("textarea")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        Object.getPrototypeOf(field),
        "value",
      )!.set!.call(field, "fixture words");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => document.querySelector("form")!.requestSubmit());
    return started.at(-1);
  };
  return { send };
}

test("work begun on one's own joined computer takes a folder of that computer, not the latest of another", async () => {
  // The kernel's computer is someone else's and closed; the latest session ran there.
  const { send } = await box(
    [host("kernel", { here: true, person_id: "other" }), host("birch", {})],
    [
      session("there", "/kernel/only", "kernel", 30),
      session("mine", "/birch/project", "birch", 20),
    ],
  );
  expect(await send()).toMatchObject({
    host: "birch",
    workspace: "/birch/project",
  });
});

test("a folder kept for one computer is not sent to another", async () => {
  // Chosen for work on the kernel's computer, which is one's own.
  last.set({ with: "pi", folder: "/kernel/kept" });
  const hosts = [host("kernel", { here: true }), host("birch", {})];
  const sessions = [
    session("there", "/kernel/kept", "kernel", 30),
    session("mine", "/birch/project", "birch", 20),
  ];
  const { send } = await box(hosts, sessions);
  expect(await send()).toMatchObject({ workspace: "/kernel/kept" });
  expect((await send())!.host).toBeUndefined();
  await act(async () => root?.unmount());
  document.body.replaceChildren();
  // The same person, where only the joined computer may start work.
  const away = await box(
    [host("kernel", { here: true, person_id: "other" }), host("birch", {})],
    sessions,
  );
  expect(await away.send()).toMatchObject({
    host: "birch",
    workspace: "/birch/project",
  });
});

test("new work in a folder of the list begins on that folder's computer's folder", async () => {
  workIn("/birch/other", "birch");
  const { send } = await box(
    [host("kernel", { here: true, person_id: "other" }), host("birch", {})],
    [session("mine", "/birch/project", "birch", 20)],
  );
  expect(await send()).toMatchObject({
    host: "birch",
    workspace: "/birch/other",
  });
});
