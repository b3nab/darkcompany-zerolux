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

test("only the failure a session last stopped on gets its words: not what it needs now, nor one its lines do not show yet", async () => {
  const now = Date.now();
  const session = (id: string, more: Record<string, unknown>) => ({
    id,
    owner_id: owner.id,
    title: id,
    workspace: "/work",
    harness: "codex",
    status: "connected",
    activity: "idle",
    ...more,
  });
  const chat = {
    sessions: [
      // It needs something now; its old failure kept no words.
      session("waits", {
        status: "attention",
        attention_reason: "fixture-17 is signed out",
        last_turn: "completed",
      }),
      // Both: the failure's own words are the failure's.
      session("both", {
        status: "attention",
        attention_reason: "fixture-17 is signed out",
        last_turn: "error",
        last_failure: "fixture-91 refused the build",
      }),
      // It failed again since its lines were read: the stroke shown is an earlier failure.
      session("ahead", {
        last_turn: "error",
        last_failure: "fixture-44 ran out",
      }),
    ],
    approvals: [],
    conversations: [],
  } as unknown as Chat;
  const failed = { kind: "failed", from: now - 300000, to: now - 300000 };
  const lines = {
    sessions: {
      waits: [failed],
      both: [failed],
      ahead: [
        failed,
        { kind: "working", from: now - 240000, to: now - 120000 },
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
  const said = async (title: string) => {
    const stroke = [
      ...container.querySelectorAll<HTMLButtonElement>(
        "[role=region] button[aria-keyshortcuts]",
      ),
    ].find((one) =>
      one.getAttribute("aria-label")?.startsWith(`${title}, failed`),
    )!;
    await act(async () => stroke.focus());
    return container.querySelector("[role=tooltip]")?.textContent ?? "";
  };
  expect(await said("waits")).not.toContain("fixture-17");
  expect(await said("both")).toContain("fixture-91 refused the build");
  expect(await said("both")).not.toContain("fixture-17");
  expect(await said("ahead")).not.toContain("fixture-44");
});
