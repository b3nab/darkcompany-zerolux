import { afterAll, expect, test } from "bun:test";
import { act } from "react";
import { Window } from "happy-dom";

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
const { useAnswerDraft } = await import("@zerolux/chat");
afterAll(() => {
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

test("what is written in a request's form stays with the request until it is answered", async () => {
  function Form({ request }: { request: string }) {
    const [answer, write, sent] = useAnswerDraft(request, () => ({
      text: "as offered",
      picks: [] as string[],
    }));
    return (
      <form>
        <output>{JSON.stringify(answer)}</output>
        <button
          type="button"
          name="write"
          onClick={() =>
            write((was) => ({
              text: "my own words",
              picks: [...was.picks, "b"],
            }))
          }
        />
        <button type="button" name="sent" onClick={sent} />
      </form>
    );
  }
  const open = async (request: string) => {
    const host = document.createElement("div");
    const root = createRoot(host);
    await act(() => root.render(<Form request={request} />));
    const press = (name: string) =>
      act(() => {
        (
          host.querySelector(`button[name=${name}]`) as unknown as HTMLElement
        ).click();
      });
    return {
      shown: () => JSON.parse(host.querySelector("output")!.textContent!),
      press,
      close: () => act(() => root.unmount()),
    };
  };
  // Opened: what the request offers. Written and chosen, then the view goes away.
  let view = await open("r1");
  expect(view.shown()).toEqual({ text: "as offered", picks: [] });
  await view.press("write");
  expect(view.shown()).toEqual({ text: "my own words", picks: ["b"] });
  await view.close();
  // Opened again, as after a reload: it is as it was left; another request has its own.
  view = await open("r1");
  expect(view.shown()).toEqual({ text: "my own words", picks: ["b"] });
  const other = await open("r2");
  expect(other.shown()).toEqual({ text: "as offered", picks: [] });
  await other.close();
  // Answered, nothing of it is kept.
  await view.press("sent");
  await view.close();
  view = await open("r1");
  expect(view.shown()).toEqual({ text: "as offered", picks: [] });
  await view.close();
});
