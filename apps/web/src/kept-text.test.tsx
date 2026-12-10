import { afterAll, expect, test } from "bun:test";
import { act } from "react";
import { Window } from "happy-dom";

const browser = new Window({ url: "https://fixture.example.test" });
const globals = {
  window: browser,
  document: browser.document,
  navigator: browser.navigator,
  IS_REACT_ACT_ENVIRONMENT: true,
};
const previous = new Map(
  Object.keys(globals).map((key) => [
    key,
    Object.getOwnPropertyDescriptor(globalThis, key),
  ]),
);
for (const [key, value] of Object.entries(globals))
  Object.defineProperty(globalThis, key, {
    configurable: true,
    writable: true,
    value,
  });
const { createRoot } = await import("react-dom/client");
const { useKeptEdit, useKeptText } = await import("@zerolux/chat");

afterAll(() => {
  for (const [key, descriptor] of previous)
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else delete (globalThis as Record<string, unknown>)[key];
});

async function shown<T>(use: () => T) {
  let now!: T;
  function Probe() {
    now = use();
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Probe />));
  return { now: () => now, close: () => act(async () => root.unmount()) };
}

test("a field's words, and an item's edit, are found again when the view opens again; closed, nothing is kept", async () => {
  const field = await shown(() => useKeptText("aside:aspen"));
  await act(async () => field.now()[1]("Why the parser?"));
  await field.close();
  const again = await shown(() => useKeptText("aside:aspen"));
  expect(again.now()[0]).toBe("Why the parser?");
  await act(async () => again.now()[1](""));
  await again.close();
  expect((await shown(() => useKeptText("aside:aspen"))).now()[0]).toBe("");

  // A field that starts with words can be emptied, as one with none.
  const titled = await shown(() => useKeptText("new-chat:title", "Team"));
  await act(async () => titled.now()[1]("Design"));
  await act(async () => titled.now()[1](""));
  expect(titled.now()[0]).toBe("");
  await titled.close();
  expect(
    (await shown(() => useKeptText("new-chat:title", "Team"))).now()[0],
  ).toBe("Team");

  const items = [
    { id: "q1", text: "first" },
    { id: "q2", text: "second" },
  ];
  const list = await shown(() => useKeptEdit("queued", items));
  await act(async () => list.now()[1]({ id: "q2", text: "second, better" }));
  await list.close();
  const reopened = await shown(() => useKeptEdit("queued", items));
  expect(reopened.now()[0]).toEqual({ id: "q2", text: "second, better" });
  await act(async () => reopened.now()[1](undefined));
  await reopened.close();
  expect((await shown(() => useKeptEdit("queued", items))).now()[0]).toBe(
    undefined,
  );
});
