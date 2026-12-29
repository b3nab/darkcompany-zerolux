import { afterEach, expect, test } from "bun:test";
import { act } from "react";
import { testWindow } from "./test-window";
import type { Chat } from "@zerolux/chat";

testWindow();
const { createRoot } = await import("react-dom/client");
const {
  haveExtensionMade,
  setKernelFetch,
  uiNotice,
  uiResync,
  useExtensionRead,
  useExtensionsFolder,
} = await import("@zerolux/chat");
let root: ReturnType<typeof createRoot> | undefined;
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
  setKernelFetch();
});

test("identical reads share a request, follow a change during it and retain results only for the same input", async () => {
  const calls: ReturnType<typeof Promise.withResolvers<Response>>[] = [];
  setKernelFetch(() => {
    const call = Promise.withResolvers<Response>();
    calls.push(call);
    return call.promise;
  });
  let retry!: () => void;
  function View({ id }: { id: string }) {
    const { data, failed, again } = useExtensionRead<string>("source", "read", {
      id,
    });
    retry = again;
    return <output data-failed={!!failed}>{data}</output>;
  }
  root = createRoot(document.body.appendChild(document.createElement("div")));
  const draw = (id: string) =>
    act(async () =>
      root!.render(
        <>
          <View id={id} />
          <View id={id} />
        </>,
      ),
    );
  const shown = () =>
    [...document.querySelectorAll("output")].map((el) => el.textContent);
  const answer = (at: number, result?: string) =>
    act(async () =>
      calls[at]!.resolve(
        result
          ? Response.json({ result })
          : new Response(null, { status: 503 }),
      ),
    );
  await draw("a");
  await draw("a");
  await act(async () => {
    uiNotice({ type: "extension.event", event: "source/changed" });
    uiResync();
  });
  expect(calls).toHaveLength(1);
  await answer(0, "old");
  expect(calls).toHaveLength(2);
  await answer(1, "a1");
  expect(shown()).toEqual(["a1", "a1"]);
  await act(async () => retry());
  await answer(2);
  expect(shown()).toEqual(["a1", "a1"]);
  expect(document.querySelectorAll('[data-failed="true"]')).toHaveLength(2);
  await draw("b");
  expect(shown()).toEqual(["", ""]);
  await draw("c");
  await answer(4, "c1");
  await answer(3, "late");
  expect(shown()).toEqual(["c1", "c1"]);
  await act(async () => root!.render(null));
  uiResync();
  expect(calls).toHaveLength(5);
});

test("revoked access clears a previously readable result", async () => {
  let allowed = true;
  setKernelFetch(async () =>
    allowed
      ? Response.json({ result: 42 })
      : new Response(null, { status: 403 }),
  );
  function View() {
    const read = useExtensionRead<number>("source", "read", {});
    return <output data-failed={!!read.failed}>{read.data}</output>;
  }
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root!.render(<View />));
  const result = document.querySelector("output")!;
  expect(result.textContent).toBe("42");
  allowed = false;
  await act(async () => uiResync());
  expect(result.dataset.failed).toBe("true");
  expect(result.textContent).toBe("");
  allowed = true;
  await act(async () => uiResync());
  expect(result.textContent).toBe("42");
});

test("changing kernels clears the previous extension folder even when the new one cannot be read", async () => {
  setKernelFetch(async (url) =>
    url.includes("local")
      ? Response.json({ home: "/home/a" })
      : new Response(null, { status: 503 }),
  );
  function View({ server }: { server: string }) {
    return <output>{useExtensionsFolder(server)}</output>;
  }
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root!.render(<View server="https://local.test" />));
  expect(document.querySelector("output")!.textContent).toBe(
    "/home/a/extensions",
  );
  await act(async () => root!.render(<View server="https://other.test" />));
  expect(document.querySelector("output")!.textContent).toBe("");
});

test("a failed start reports where the new extension was saved, with the original error", async () => {
  const folder = "C:\\Work\\new-extension-7";
  const cause = new Error("fixture-error");
  let input: unknown;
  setKernelFetch(async () => Response.json({ folder }));
  const chat = {
    createSession: async (created: unknown) => {
      input = created;
      throw cause;
    },
  } as unknown as Chat;
  const error = await haveExtensionMade(chat, "example", "pi").catch(
    (error: Error) => error,
  );
  expect(input).toEqual({ workspace: folder, harness: "pi" });
  expect(error).toBeInstanceOf(Error);
  expect((error as Error).cause).toBe(cause);
  expect((error as Error).message).toContain(folder);
});
