import { afterEach, expect, test } from "bun:test";
import type { Actor, Chat } from "@zerolux/chat";
import { act } from "react";
import { testWindow } from "./test-window";

testWindow();
const { MemoryRouter } = await import("react-router");
const { NewWork } = await import("./Home");
const { Timeline } = await import("./Timeline");
const { terminalKeys } = await import("./SessionCode");
const { createRoot } = await import("react-dom/client");
const { setKernelFetch } = await import("@zerolux/chat");
const { Composer } = await import("./components/composer");
const { FolderInput } = await import("./folder-input");

const container = document.body.appendChild(document.createElement("div"));
const root = createRoot(container);
afterEach(async () => {
  await act(async () => root.render(null));
  setKernelFetch();
});

test("the shell passes Tab back to the browser only after Escape", () => {
  let takes!: (event: KeyboardEvent) => boolean;
  terminalKeys({
    textarea: document.createElement("textarea"),
    attachCustomKeyEventHandler(handler) {
      takes = handler;
    },
  });
  const key = (key: string, shiftKey = false) =>
    takes(new KeyboardEvent("keydown", { key, shiftKey }));
  expect(key("Tab")).toBe(true);
  expect(key("Tab", true)).toBe(true);
  expect(key("Escape")).toBe(true);
  expect(key("Tab")).toBe(false);
  expect(key("Tab")).toBe(true);
  expect(key("Escape")).toBe(true);
  expect(key("Shift", true)).toBe(true);
  expect(key("Tab", true)).toBe(false);
  key("Escape");
  key("x");
  expect(key("Tab")).toBe(true);
});

const press = async (key: string, shiftKey = false) => {
  await act(async () => {
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", {
        key,
        shiftKey,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await act(async () => {
    await Bun.sleep(10);
  });
};

test("the keyboard reaches alternate sends without submitting, then returns to the ordinary send", async () => {
  const calls: string[] = [];
  await act(async () =>
    root.render(
      <Composer
        label="Fixture"
        placeholder=""
        text="next"
        setText={() => {}}
        open
        working
        busy={false}
        send={() => calls.push("send")}
        later={{
          steer: () => calls.push("steer"),
          stop: () => calls.push("stop"),
        }}
        voice={{ transcription: false }}
      />,
    ),
  );
  const send = container.querySelector<HTMLButtonElement>(
    "button[type=submit]",
  )!;
  expect(send.tabIndex).toBe(0);
  send.focus();
  await press("ArrowDown");
  const items = () => document.querySelectorAll<HTMLElement>("[role=menuitem]");
  expect(items()).toHaveLength(2);
  expect(document.activeElement?.closest("[role=menu]")).toBeTruthy();
  await press("Escape");
  expect(document.activeElement === send).toBe(true);
  expect(calls).toEqual([]);
  await act(async () => send.click());
  expect(calls).toEqual(["send"]);
  expect(items()).toHaveLength(0);
  await press("ContextMenu");
  await press("ArrowUp");
  expect(document.activeElement === items()[1]).toBe(true);
  await press("Enter");
  expect(calls).toEqual(["send", "stop"]);
});

test("folder picking and descending are separate keyboard stops", async () => {
  const chosen: string[] = [];
  const paths: string[] = [];
  setKernelFetch(async (url) => {
    const path =
      new URL(url, window.location.href).searchParams.get("path") ?? "/work";
    paths.push(path);
    return Response.json({
      path,
      name: path.split("/").at(-1),
      home: "/work",
      parent: "/",
      truncated: false,
      folders: [{ path: path + "/one", name: "one", hidden: false }],
    });
  });
  await act(async () =>
    root.render(
      <FolderInput value="/work" onChange={(path) => chosen.push(path)} />,
    ),
  );
  await act(async () => container.querySelector("button")!.click());
  const pick = () =>
    document.querySelector<HTMLButtonElement>("li button[aria-pressed]")!;
  const enter = document.querySelector<HTMLButtonElement>(
    "li button[aria-label]",
  )!;
  expect(pick().tabIndex).toBe(0);
  expect(enter.tabIndex).toBe(0);
  await act(async () => pick().click());
  expect(pick().getAttribute("aria-pressed")).toBe("true");
  expect(paths).toEqual(["/work"]);
  await act(async () => enter.click());
  expect(paths).toEqual(["/work", "/work/one"]);
  expect(pick().getAttribute("aria-pressed")).toBe("false");
  await act(async () => pick().click());
  const choose = [
    ...document.querySelectorAll<HTMLButtonElement>(
      "[data-slot=dialog-footer] button",
    ),
  ].at(-1)!;
  await act(async () => choose.click());
  expect(chosen).toEqual(["/work/one/one"]);
});

const owner = { id: "fixture", name: "Fixture", kind: "human" } as Actor;
test("a new composer preserves restored focus, including Space on switches, but still takes focus inside its dialog", async () => {
  setKernelFetch(async () => Response.json({}));
  const chat = { sessions: [], conversations: [] } as unknown as Chat;
  const box = (
    <MemoryRouter>
      <NewWork
        chat={chat}
        actors={[owner]}
        owner={owner}
        owns
        busy={false}
        perform={async () => true}
        autoFocus
      />
    </MemoryRouter>
  );
  const control = document.body.appendChild(document.createElement("span"));
  control.role = "switch";
  control.tabIndex = 0;
  try {
    control.focus();
    await act(async () => root.render(box));
    await act(async () => {
      await Bun.sleep(65);
    });
    expect(document.activeElement === control).toBe(true);
    await press(" ");
    expect(document.activeElement === control).toBe(true);
    await act(async () => root.render(<div role="dialog">{box}</div>));
    await act(async () => {
      await Bun.sleep(65);
    });
    expect(document.activeElement === container.querySelector("textarea")).toBe(
      true,
    );
  } finally {
    control.remove();
  }
});

test("one tab stop per timeline row reaches earlier activity with the arrow keys", async () => {
  const now = Date.now();
  const chat = {
    sessions: [
      {
        id: "work",
        owner_id: owner.id,
        title: "Fixture",
        workspace: "/work",
        harness: "codex",
      },
    ],
    approvals: [],
    conversations: [],
  } as unknown as Chat;
  const lines = {
    sessions: {
      work: [
        { kind: "working", from: now - 120000, to: now - 60000 },
        { kind: "asks", from: now - 60000, to: null },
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
  expect(strokes.map((one) => one.tabIndex)).toEqual([-1, 0]);
  await act(async () => strokes[1]!.focus());
  const tip = () => container.querySelector("[role=tooltip]")?.textContent;
  const before = tip();
  expect(before).toBeTruthy();
  await press("ArrowLeft");
  expect(document.activeElement === strokes[0]).toBe(true);
  expect(tip()).not.toBe(before);
  await press("ArrowRight");
  expect(document.activeElement === strokes[1]).toBe(true);
});

test("an open preview puts its actions just after the row and Escape restores the row", async () => {
  const { PreviewCard, PreviewCardTrigger, PreviewCardContent } =
    await import("./components/ui/preview-card");
  await act(async () =>
    root.render(
      <PreviewCard>
        <PreviewCardTrigger delay={12} render={<button />}>
          Row
        </PreviewCardTrigger>
        <PreviewCardContent>
          <button>One</button>
          <button>Two</button>
        </PreviewCardContent>
      </PreviewCard>,
    ),
  );
  const row = container.querySelector("button")!;
  await act(async () => row.focus());
  await act(async () => {
    await Bun.sleep(28);
  });
  const actions = () =>
    document.querySelectorAll<HTMLButtonElement>(
      "[data-slot=preview-card-content] button",
    );
  expect(actions()).toHaveLength(2);
  await press("Tab");
  expect(document.activeElement === actions()[0]).toBe(true);
  await press("Tab", true);
  expect(document.activeElement === row).toBe(true);
  await press("Tab");
  expect(document.activeElement === actions()[0]).toBe(true);
  await press("Escape");
  expect(document.activeElement === row).toBe(true);
  await act(async () => {
    await Bun.sleep(28);
  });
  expect(actions()).toHaveLength(0);
});
