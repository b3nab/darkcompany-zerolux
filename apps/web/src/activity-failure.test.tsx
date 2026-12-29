import { afterEach, expect, test } from "bun:test";
import type { Actor, Chat } from "@zerolux/chat";
import { act } from "react";
import { testWindow } from "./test-window";

testWindow();
const { MemoryRouter } = await import("react-router");
const { Timeline } = await import("./Timeline");
const { createRoot } = await import("react-dom/client");
const { setKernelFetch } = await import("@zerolux/chat");

const container = document.body.appendChild(document.createElement("div"));
const root = createRoot(container);
afterEach(async () => {
  await act(async () => root.render(null));
  setKernelFetch();
});

const owner = { id: "owner", name: "Owner", kind: "human" } as unknown as Actor;

test("a session that stopped on an error says why, at its last failure in Activity", async () => {
  const now = Date.now();
  const chat = {
    sessions: [
      {
        id: "work",
        owner_id: owner.id,
        title: "Fixture",
        workspace: "/work",
        harness: "codex",
        status: "connected",
        activity: "idle",
        last_turn: "error",
        last_failure: "fixture-91 refused the build",
      },
    ],
    approvals: [],
    conversations: [],
  } as unknown as Chat;
  const lines = {
    sessions: {
      work: [
        { kind: "failed", from: now - 300000, to: now - 300000 },
        { kind: "working", from: now - 240000, to: now - 120000 },
        { kind: "failed", from: now - 120000, to: now - 120000 },
      ],
    },
    chats: {},
  };
  setKernelFetch(async () => Response.json({ lines, meetings: [] }));
  await act(async () =>
    root.render(
      <MemoryRouter>
        <Timeline chat={chat} actors={[owner]} open={() => {}} />
      </MemoryRouter>,
    ),
  );
  const strokes = [
    ...container.querySelectorAll<HTMLButtonElement>(
      "[role=region] button[aria-keyshortcuts]",
    ),
  ];
  expect(strokes).toHaveLength(3);
  const tip = () => container.querySelector("[role=tooltip]")?.textContent;
  // What it last said of its failure belongs to its last failure, not to an earlier one.
  await act(async () => strokes[2]!.focus());
  expect(tip()).toContain("fixture-91 refused the build");
  await act(async () => strokes[0]!.focus());
  expect(tip()).not.toContain("fixture-91");
});
