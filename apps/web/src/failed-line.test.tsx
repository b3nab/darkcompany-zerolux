import { afterEach, expect, test } from "bun:test";
import { act } from "react";
import { testWindow } from "./test-window";

testWindow();
const { createRoot } = await import("react-dom/client");
const { FailedLine } = await import("./components/failed-line");
let root: ReturnType<typeof createRoot>;
afterEach(async () => {
  await act(async () => root?.unmount());
  document.body.replaceChildren();
});

test("what went wrong can be closed, and shows again when it happens again", async () => {
  root = createRoot(document.body.appendChild(document.createElement("div")));
  const say = (said: string, lasting = false) =>
    act(async () => root.render(<FailedLine said={said} lasting={lasting} />));
  const shown = () => document.querySelector('[role="alert"]');
  const close = () => shown()!.querySelector("button");
  await say("refused");
  expect(shown()).not.toBeNull();
  await act(async () => close()!.click());
  expect(shown()).toBeNull();
  // Another failure is another line.
  await say("refused otherwise");
  expect(shown()).not.toBeNull();
  await act(async () => close()!.click());
  // The next action begins, and fails the same way.
  await say("");
  await say("refused otherwise");
  expect(shown()).not.toBeNull();
  // What is still so goes only when it is over.
  await say("does not answer", true);
  expect(close()).toBeNull();
  await say("");
  expect(shown()).toBeNull();
});
