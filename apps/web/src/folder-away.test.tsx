import { afterEach, expect, test } from "bun:test";
import { act } from "react";
import { testWindow } from "./test-window";

testWindow();
const { createRoot } = await import("react-dom/client");
const { setKernelFetch } = await import("@zerolux/chat");
const { useFolderChoice } = await import("./folder-input");

let root: ReturnType<typeof createRoot> | undefined;
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
  setKernelFetch();
});

test("a folder on one's own joined computer is written, not walked on the kernel's", async () => {
  const asked: string[] = [];
  setKernelFetch(async (url) => {
    asked.push(new URL(url, "https://fixture.example.test").pathname);
    return Response.json({
      path: "/home",
      parent: null,
      home: "/home",
      folders: [],
    });
  });
  const chosen: string[] = [];
  function Asks() {
    const { choose, sheet } = useFolderChoice(null, (path) =>
      chosen.push(path),
    );
    return (
      <>
        <button id="away" onClick={() => choose("birch")} />
        {sheet}
      </>
    );
  }
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root!.render(<Asks />));
  await act(async () => document.querySelector<HTMLElement>("#away")!.click());
  await act(async () => {});
  // The kernel's folders are another computer's: nothing of them is read.
  expect(asked).toEqual([]);
  const field = document.querySelector<HTMLInputElement>(
    '[role="dialog"] input',
  )!;
  expect(field).not.toBeNull();
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      Object.getPrototypeOf(field),
      "value",
    )!.set!.call(field, "/home/owner/app");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  // Its foot: give up, or take what is written.
  const take = [
    ...document.querySelectorAll<HTMLButtonElement>(
      '[data-slot="dialog-footer"] button',
    ),
  ].at(-1)!;
  expect(take.disabled).toBe(false);
  await act(async () => take.click());
  expect(chosen).toEqual(["/home/owner/app"]);
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});
