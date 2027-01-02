import { afterEach, expect, test } from "bun:test";
import { act, useState } from "react";
import type { ReactNode } from "react";
import { testWindow } from "./test-window";

testWindow();
const { createRoot } = await import("react-dom/client");
const { Guard } = await import("./guard");
const said = console.error;
let root: ReturnType<typeof createRoot> | undefined;
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  console.error = said;
  localStorage.clear();
  document.body.replaceChildren();
});

test("what breaks stops alone, is kept to be looked into, and opens again", async () => {
  console.error = () => {};
  let broken = true;
  let show!: (of: string) => void;
  function Page({ of }: { of: string }) {
    if (broken && of === "/a") throw new Error("fixture");
    return <p data-page={of} />;
  }
  let count!: () => void;
  function Beside() {
    const [times, set] = useState(0);
    count = () => set((n) => n + 1);
    return <p data-beside={times} />;
  }
  function View({ children }: { children?: ReactNode }) {
    const [of, setOf] = useState("/a");
    show = setOf;
    return (
      <>
        <Guard of={of}>
          <Page of={of} />
        </Guard>
        {children}
      </>
    );
  }
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root!.render(
      <View>
        <Beside />
      </View>,
    ),
  );
  const at = (what: string) => document.querySelector<HTMLElement>(what);
  expect(at("[data-fault]")).not.toBeNull();
  // What is beside it is there, and works.
  await act(async () => count());
  expect(at("[data-beside]")!.dataset.beside).toBe("1");
  const kept = JSON.parse(localStorage.getItem("zerolux-faults")!);
  expect(kept).toHaveLength(1);
  expect(kept[0].said).toBe("fixture");
  expect(kept[0].drawn).toContain("Page");
  // Elsewhere it is drawn, and back there it is tried anew.
  await act(async () => show("/b"));
  expect(at('[data-page="/b"]')).not.toBeNull();
  await act(async () => show("/a"));
  expect(at("[data-fault]")).not.toBeNull();
  broken = false;
  await act(async () => at("[data-fault] button")!.click());
  expect(at('[data-page="/a"]')).not.toBeNull();
  expect(at("[data-beside]")!.dataset.beside).toBe("1");
});
