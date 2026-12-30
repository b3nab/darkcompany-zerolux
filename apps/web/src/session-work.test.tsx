import { afterEach, expect, test } from "bun:test";
import { act } from "react";
import type { SessionBlock } from "@zerolux/chat";
import { testWindow } from "./test-window";

testWindow();
const { createRoot } = await import("react-dom/client");
const { setDensity } = await import("@/components/density");
const { SessionBlocks } = await import("@/components/session-blocks");

let root: ReturnType<typeof createRoot> | undefined;
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
});

const at = (n: number) => `2026-01-01T10:00:0${n}.000Z`;
const words = (n: number, text: string): SessionBlock => ({
  key: `${n}.0`,
  time: at(n),
  kind: "text",
  text,
});
const command = (n: number): SessionBlock => ({
  key: `${n}.0`,
  time: at(n),
  kind: "tool",
  id: `t${n}`,
  name: "Bash",
  input: { command: `aspen ${n}` },
  result: { output: `birch ${n}`, error: false, time: at(n) },
});
const work: SessionBlock[] = [
  { key: "0.0", time: at(0), kind: "input", text: "Go", chat: null, at: 0 },
  words(1, "First"),
  command(2),
  { key: "3.0", time: at(3), kind: "thinking", text: "Cedar" },
  command(4),
];
const over: SessionBlock[] = [
  ...work,
  words(5, "Done"),
  { key: "6.0", time: at(6), kind: "turn", status: "completed", since: at(0) },
];

async function show(props: Parameters<typeof SessionBlocks>[0]) {
  if (!root) {
    const box = document.body.appendChild(document.createElement("div"));
    root = createRoot(box);
  }
  await act(async () => root!.render(<SessionBlocks {...props} />));
}
const lines = () => [
  ...document.querySelectorAll<HTMLButtonElement>("button[aria-expanded]"),
];
const place = (n: number) => document.querySelector(`[data-at="${n}"]`);

test("work is one closed line in compact density, and opens on every step of it", async () => {
  setDensity("compact");
  await show({ blocks: work, working: true });
  expect(lines()).toHaveLength(1);
  expect(place(2)).toBeNull();
  await act(async () => lines()[0]!.click());
  for (const n of [2, 3, 4]) expect(place(n)).not.toBeNull();
  // More of it comes in where it is open.
  await show({ blocks: [...work, command(5)], working: true });
  expect(place(5)).not.toBeNull();
});

test("what its reader opened stays open when the turn it is in ends", async () => {
  setDensity("compact");
  await show({ blocks: work, working: true });
  await act(async () => lines()[0]!.click());
  await show({ blocks: over });
  expect(place(2)).not.toBeNull();
  // Closed by hand it is closed, and one nobody opened never was open.
  await act(async () => lines()[0]!.click());
  expect(lines()[0]!.getAttribute("aria-expanded")).toBe("false");
});

test("a link to a step opens the work that has it, however deep", async () => {
  setDensity("compact");
  await show({ blocks: over });
  expect(place(4)).toBeNull();
  await act(async () => root!.unmount());
  root = undefined;
  await show({ blocks: over, place: 4 });
  expect(place(4)).not.toBeNull();
});
