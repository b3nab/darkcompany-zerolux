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
