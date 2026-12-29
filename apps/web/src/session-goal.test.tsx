import { afterEach, expect, test } from "bun:test";
import { act } from "react";
import type { ChatSession, LiveRead, SessionGoal } from "@zerolux/chat";
import { testWindow } from "./test-window";

testWindow();
const { createRoot } = await import("react-dom/client");
const { setKernelFetch } = await import("@zerolux/chat");
const { GoalCard } = await import("./SessionGoal");

let root: ReturnType<typeof createRoot> | undefined;
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
  setKernelFetch();
});

let made = 0;
/** The goal's card of a session of this harness, and what it asks the kernel to change. */
async function card(harness: ChatSession["harness"], goal: SessionGoal | null) {
  const id = `goal-${harness}-${++made}`;
  const sent: { method: string; body: unknown }[] = [];
  setKernelFetch(async (_url, init) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    sent.push({ method: init?.method ?? "GET", body });
    return Response.json({ goal: { ...goal, ...body } });
  });
  const live: LiveRead = { seq: 0, items: [], goal };
  root = createRoot(document.body.appendChild(document.createElement("div")));
  const allow = (write: boolean) =>
    act(async () =>
      root!.render(
        <GoalCard
          session={{ id, harness } as ChatSession}
          read={async () => live}
          write={write}
          busy={false}
          perform={async (work) => {
            await work();
            return true;
          }}
        />,
      ),
    );
  await allow(true);
  await act(async () => {});
  const section = () => document.querySelector<HTMLElement>("section")!;
  const buttons = () => [...section().querySelectorAll("button")];
  const write = async (text: string) => {
    const field = section().querySelector("textarea")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        Object.getPrototypeOf(field),
        "value",
      )!.set!.call(field, text);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const press = (button: HTMLElement) => act(async () => button.click());
  const save = () =>
    act(async () =>
      section()
        .querySelector("form")!
        .dispatchEvent(
          new Event("submit", { bubbles: true, cancelable: true }),
        ),
    );
  return { sent, section, buttons, write, press, save, allow };
}

const codex: SessionGoal = {
  objective: "All tests pass",
  status: "active",
  token_budget: 50_000,
  tokens_used: 1200,
  time_used_seconds: 600,
};
// Claude Code counts neither tokens nor time for it, and takes its objective alone.
const claude: SessionGoal = {
  objective: "All tests pass",
  status: "active",
  token_budget: null,
  tokens_used: null,
  time_used_seconds: null,
};

test("Claude Code's goal is shown with what it has: its objective and where it stands", async () => {
  const theirs = await card("codex", codex);
  // Pause, finish, change, clear.
  expect(theirs.buttons()).toHaveLength(4);
  await act(async () => root?.unmount());
  document.body.replaceChildren();

  const own = await card("claude-code", claude);
  expect(own.section().textContent).toContain("All tests pass");
  expect(own.section().textContent).not.toMatch(/null|NaN|undefined/);
  // Nothing pauses or finishes it from here: it is changed or cleared.
  expect(own.buttons()).toHaveLength(2);
  await own.press(own.buttons()[0]!);
  expect(own.section().querySelector("textarea")!.value).toBe("All tests pass");
  // No tokens to give it.
  expect(own.section().querySelector("input")).toBeNull();
  await own.write("The build is green");
  await own.save();
  expect(own.sent).toEqual([
    { method: "PUT", body: { objective: "The build is green" } },
  ]);
});

test("a goal set for Claude Code sends its objective alone, and Codex's starts active with its tokens", async () => {
  const own = await card("claude-code", null);
  await own.press(own.buttons()[0]!);
  await own.write("Ship it");
  await own.save();
  expect(own.sent).toEqual([{ method: "PUT", body: { objective: "Ship it" } }]);
  await act(async () => root?.unmount());
  document.body.replaceChildren();

  const theirs = await card("codex", null);
  await theirs.press(theirs.buttons()[0]!);
  await theirs.write("Ship it");
  await theirs.save();
  expect(theirs.sent).toEqual([
    {
      method: "PUT",
      body: { objective: "Ship it", token_budget: null, status: "active" },
    },
  ]);
});

test("a goal being written is not offered to who may only read, and waits for whoever may write again", async () => {
  const own = await card("codex", codex);
  await own.press(own.buttons()[2]!);
  await own.write("The build is green");
  expect(own.section().querySelector("form")).not.toBeNull();
  await own.allow(false);
  expect(own.section().querySelector("form")).toBeNull();
  expect(own.buttons()).toHaveLength(0);
  await own.allow(true);
  expect(own.section().querySelector("textarea")!.value).toBe(
    "The build is green",
  );
});
