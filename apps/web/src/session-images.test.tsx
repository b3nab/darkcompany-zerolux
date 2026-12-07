import { afterAll, expect, test } from "bun:test";
import { act } from "react";
import { Window } from "happy-dom";
import { useSessionImages } from "./components/session-images";

const browser = new Window({ url: "https://fixture.example.test" });
const previous = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  window: browser,
  document: browser.document,
  navigator: browser.navigator,
  IS_REACT_ACT_ENVIRONMENT: true,
})) {
  previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { configurable: true, value });
}
const { createRoot } = await import("react-dom/client");
afterAll(() => {
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

test("file drags across the history and its children stage images once without submitting or replacing the draft", async () => {
  let submits = 0;
  function Session({ enabled }: { enabled: boolean }) {
    const images = useSessionImages(enabled);
    return (
      <section {...images.drop}>
        <article>
          <p />
        </article>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submits++;
          }}
        >
          <textarea defaultValue="draft" />
          {images.chips}
        </form>
        {images.overlay}
      </section>
    );
  }
  const host = document.createElement("div"),
    root = createRoot(host);
  const file = () =>
    new File(["fixture"], crypto.randomUUID() + ".png", { type: "image/png" });
  const drag = async (
    target: string,
    type: string,
    files: File[] = [],
    types = ["Files"],
  ) => {
    const event = new browser.Event(type, { bubbles: true, cancelable: true });
    const transfer = {
      types,
      items: files.map((f) => ({ kind: "file", type: f.type })),
      files,
      dropEffect: "none",
    };
    Object.defineProperty(event, "dataTransfer", { value: transfer });
    await act(() => {
      host.querySelector(target)!.dispatchEvent(event as unknown as Event);
    });
    return transfer;
  };
  try {
    await act(() => root.render(<Session enabled />));
    await drag("article", "dragenter", [], ["text/plain"]);
    expect(host.querySelector("[role=status]")).toBeNull();
    await drag("article", "dragenter");
    await drag("p", "dragenter");
    await drag("article", "dragleave");
    expect(host.querySelector("[role=status]")).not.toBeNull();
    expect((await drag("p", "dragover")).dropEffect).toBe("copy");
    await drag("p", "drop", [file(), file()]);
    expect(host.querySelectorAll("form img").length).toBe(2);
    expect(host.querySelector("[role=status]")).toBeNull();
    await drag("textarea", "dragenter");
    await drag("textarea", "dragleave");
    expect(host.querySelector("[role=status]")).toBeNull();
    await drag("textarea", "drop", [file()]);
    expect(host.querySelectorAll("img").length).toBe(3);
    await act(() => root.render(<Session enabled={false} />));
    await drag("article", "dragenter");
    expect(host.querySelector("[role=status]")).toBeNull();
    await drag("article", "drop", [file()]);
    expect(host.querySelectorAll("img").length).toBe(3);
    expect(host.querySelector("textarea")!.value).toBe("draft");
    expect(submits).toBe(0);
  } finally {
    await act(() => root.unmount());
  }
});

test("images attached to what is being written are kept as they change, and there again when the session is opened again", async () => {
  // Where a client keeps them: read once at the start, written at each change.
  let saved: File[] = [];
  let saves = 0;
  let read = Promise.withResolvers<File[]>();
  const kept = {
    load: () => read.promise,
    async save(files: File[]) {
      saved = files;
      saves++;
      return true;
    },
  };
  function Session() {
    const images = useSessionImages(true, kept);
    return (
      <section {...images.drop}>
        <form>{images.chips}</form>
      </section>
    );
  }
  const file = (name: string) => new File([name], name, { type: "image/png" });
  const drop = async (host: Element, files: File[]) => {
    const event = new browser.Event("drop", {
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(event, "dataTransfer", {
      value: { types: ["Files"], items: [], files, dropEffect: "none" },
    });
    // Its place answers whether it keeps them, within the same step.
    await act(async () => {
      host.querySelector("section")!.dispatchEvent(event as unknown as Event);
    });
  };
  const open = async () => {
    const host = document.createElement("div");
    const root = createRoot(host);
    await act(() => root.render(<Session />));
    return { host, close: () => act(() => root.unmount()) };
  };

  // Nothing was kept: attached, then one taken out, they are kept as they are now.
  let view = await open();
  await act(async () => read.resolve([]));
  await drop(view.host, [file("a.png"), file("b.png")]);
  expect(saved.map((one) => one.name)).toEqual(["a.png", "b.png"]);
  await act(async () => {
    (view.host.querySelector("form button") as unknown as HTMLElement).click();
  });
  expect(saved.map((one) => one.name)).toEqual(["b.png"]);
  await view.close();

  // Opened again: until what was kept is read, the empty box erases nothing; then it is
  // in the box, and what is attached next is kept beside it.
  read = Promise.withResolvers<File[]>();
  const before = saves;
  view = await open();
  expect(view.host.querySelectorAll("img").length).toBe(0);
  expect(saves).toBe(before);
  expect(saved.map((one) => one.name)).toEqual(["b.png"]);
  await act(async () => read.resolve(saved));
  expect(view.host.querySelectorAll("img").length).toBe(1);
  await drop(view.host, [file("c.png")]);
  expect(saved.map((one) => one.name)).toEqual(["b.png", "c.png"]);
  await view.close();
});
