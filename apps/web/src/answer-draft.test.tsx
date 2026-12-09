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
const {
  answerDraftOf,
  currentDrafts,
  forgetAnswerDraft,
  keepAnswerDraftsOf,
  kernelUrl,
  saveAnswerDraft,
  useAnswerDraft,
} = await import("@zerolux/chat");
afterAll(() => {
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

test("what is written in a request's form stays with the request while it is asked; a secret is never written down", async () => {
  function Form({ request, place }: { request: string; place?: string }) {
    const [answer, write] = useAnswerDraft(
      request,
      (kept?: { text: string; secret: string; picks: string[] }) => ({
        text: "as offered",
        secret: "",
        picks: [],
        ...kept,
      }),
      (now) => ({ ...now, secret: "" }),
      place,
    );
    return (
      <form>
        <output>{JSON.stringify(answer)}</output>
        <button
          type="button"
          name="write"
          onClick={() =>
            write((was) => ({
              text: "my own words",
              secret: "hunter2",
              picks: [...was.picks, "b"],
            }))
          }
        />
      </form>
    );
  }
  const open = async (request: string, place?: string) => {
    const host = document.createElement("div");
    const root = createRoot(host);
    await act(() => root.render(<Form request={request} place={place} />));
    return {
      shown: () => JSON.parse(host.querySelector("output")!.textContent!),
      write: () =>
        act(() => {
          (host.querySelector("button") as unknown as HTMLElement).click();
        }),
      close: () => act(() => root.unmount()),
    };
  };
  const offered = { text: "as offered", secret: "", picks: [] };
  // Opened and left untouched, nothing is written down for it.
  let view = await open("r1");
  expect(view.shown()).toEqual(offered);
  await view.close();
  expect(Object.keys(currentDrafts())).toEqual([]);
  // Written and chosen: the view has all of it, the secret too.
  view = await open("r1");
  await view.write();
  expect(view.shown()).toEqual({
    text: "my own words",
    secret: "hunter2",
    picks: ["b"],
  });
  await view.close();
  // Nothing written down holds the secret.
  expect(JSON.stringify(currentDrafts())).not.toContain("hunter2");
  // Opened again, as after a reload: as it was left, without the secret; another request
  // has its own.
  view = await open("r1");
  expect(view.shown()).toEqual({
    text: "my own words",
    secret: "",
    picks: ["b"],
  });
  await view.close();
  const other = await open("r2");
  expect(other.shown()).toEqual(offered);
  await other.write();
  await other.close();
  // Only the requests still asked keep theirs: one answered anywhere keeps nothing.
  keepAnswerDraftsOf(kernelUrl(), ["r2"]);
  view = await open("r1");
  expect(view.shown()).toEqual(offered);
  await view.close();
  view = await open("r2");
  expect(view.shown().text).toBe("my own words");
  await view.close();
  forgetAnswerDraft(kernelUrl(), "r2");
  expect(Object.keys(currentDrafts())).toEqual([]);
  // One store keeps the requests of every kernel and workspace a client has: each place
  // has its own, and what one reads of its requests lets go of nothing kept for another.
  const here = "http://192.0.2.10";
  view = await open("r3", here);
  await view.write();
  await view.close();
  for (const elsewhere of [`${here}:4310`, `${here}/w/aspen`, kernelUrl()])
    keepAnswerDraftsOf(elsewhere, []);
  view = await open("r3", here);
  expect(view.shown().text).toBe("my own words");
  await view.close();
  view = await open("r3", `${here}/w/aspen`);
  expect(view.shown()).toEqual(offered);
  await view.close();
  keepAnswerDraftsOf(here, []);
  expect(Object.keys(currentDrafts())).toEqual([]);
});

test("a form on the screen shows what is written for its request elsewhere, and keeps the secret it holds", async () => {
  interface Answer {
    text: string;
    secret: string;
    picks: string[];
  }
  function Form({ request }: { request: string }) {
    const [answer, write] = useAnswerDraft<Answer>(
      request,
      (kept, held) => ({
        text: "as offered",
        picks: [],
        ...kept,
        secret: held?.secret ?? "",
      }),
      (now) => ({ ...now, secret: "" }),
    );
    return (
      <form>
        <output>{JSON.stringify(answer)}</output>
        <button
          type="button"
          onClick={() =>
            write((was) => ({
              text: "my own words",
              secret: "hunter2",
              picks: [...was.picks, "b"],
            }))
          }
        />
      </form>
    );
  }
  const open = async (request: string) => {
    const host = document.createElement("div");
    const root = createRoot(host);
    await act(() => root.render(<Form request={request} />));
    return {
      shown: () => JSON.parse(host.querySelector("output")!.textContent!),
      write: () =>
        act(() => {
          (host.querySelector("button") as unknown as HTMLElement).click();
        }),
      close: () => act(() => root.unmount()),
    };
  };
  const place = kernelUrl();
  // Two views of one request, as its card in a session and in another panel: one untouched.
  const view = await open("r5");
  const beside = await open("r5");
  await view.write();
  // Written elsewhere, as the voice line keeps what it heard: both show it at once, the
  // secret one of them holds still there.
  await act(() =>
    saveAnswerDraft(place, "r5", {
      text: "said aloud",
      secret: "",
      picks: ["a"],
    }),
  );
  expect(view.shown()).toEqual({
    text: "said aloud",
    secret: "hunter2",
    picks: ["a"],
  });
  expect(beside.shown()).toEqual({
    text: "said aloud",
    secret: "",
    picks: ["a"],
  });
  expect(JSON.stringify(currentDrafts())).not.toContain("hunter2");
  // The next change is made on what is shown, and both views have it.
  await view.write();
  expect(answerDraftOf<Answer>(place, "r5")).toEqual({
    text: "my own words",
    secret: "",
    picks: ["a", "b"],
  });
  expect(beside.shown().picks).toEqual(["a", "b"]);
  // Let go, as when the request is answered: a form still shown stays as it is.
  forgetAnswerDraft(place, "r5");
  expect(view.shown().text).toBe("my own words");
  await view.close();
  await beside.close();
  expect(Object.keys(currentDrafts())).toEqual([]);
});
