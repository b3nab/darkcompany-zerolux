import { afterEach, expect, test } from "bun:test";
import { act } from "react";
import type { HarnessChange, HarnessNow, HarnessState } from "@zerolux/chat";
import { testWindow } from "./test-window";

testWindow();
const { createRoot } = await import("react-dom/client");
const {
  harnessNotice,
  harnessResync,
  kernelUrl,
  setKernelFetch,
  setKernelUrl,
  useHarness,
} = await import("@zerolux/chat");
const original = kernelUrl();
const container = document.body.appendChild(document.createElement("div"));
const root = createRoot(container);
let latest: HarnessNow;

afterEach(async () => {
  await act(async () => root.render(null));
  setKernelFetch();
  setKernelUrl(original);
});

const reply = (version: string) =>
  Response.json({
    version,
    context: [],
    servers: [],
    skills: [],
    agents: [],
    memory: [],
    hooks: [],
    ways: [],
    next: null,
  } satisfies HarnessState);

function View({ session, revision }: { session: string; revision?: number }) {
  latest = useHarness(session, revision);
  return <span>{latest.state?.version}</span>;
}

test("all views of one session share its reads, notices, and reconnections", async () => {
  let reads = 0;
  setKernelFetch(async () => reply(String(++reads)));
  const both = (revision: number) => (
    <>
      <View session="shared" revision={revision} />
      <View session="shared" revision={revision} />
    </>
  );
  await act(async () => root.render(both(1)));
  expect(reads).toBe(1);
  expect(container.textContent).toBe("11");
  await act(async () => harnessNotice("other"));
  expect(reads).toBe(1);
  await act(async () => harnessNotice("shared"));
  expect(container.textContent).toBe("22");
  await act(async () => harnessResync());
  expect(container.textContent).toBe("33");
  await act(async () => root.render(both(2)));
  expect(container.textContent).toBe("44");
  await act(async () => root.render(null));
  await act(async () => harnessResync());
  expect(reads).toBe(4);
});

test("switching session or kernel immediately drops the previous harness, even if the new one has none", async () => {
  setKernelFetch(async (url) =>
    url.endsWith("/a/harness") && !url.includes("other.test")
      ? reply("first")
      : Response.json({}, { status: 404 }),
  );
  await act(async () => root.render(<View session="a" />));
  expect(latest.state?.version).toBe("first");
  await act(async () => root.render(<View session="b" />));
  expect(latest.state).toBeUndefined();
  await act(async () => root.render(<View session="a" />));
  expect(latest.state?.version).toBe("first");
  setKernelUrl("https://other.test");
  await act(async () => root.render(<View session="a" />));
  expect(latest.state).toBeUndefined();
});

test("a read already running cannot undo a confirmed change", async () => {
  const read = Promise.withResolvers<Response>();
  setKernelFetch(async (_url, init) =>
    init?.method === "POST" ? reply("after") : read.promise,
  );
  await act(async () => root.render(<View session="slow" />));
  const change: HarnessChange = { way: "thinking", value: false };
  await act(async () => {
    await latest.change(change);
  });
  expect(latest.state?.version).toBe("after");
  await act(async () => read.resolve(reply("before")));
  expect(latest.state?.version).toBe("after");
});

test("a later session revision refreshes an in-flight read and losing access clears the old controls", async () => {
  const first = Promise.withResolvers<Response>();
  let reads = 0;
  setKernelFetch(async () =>
    ++reads === 1
      ? first.promise
      : reads === 2
        ? reply("latest")
        : Response.json({}, { status: 403 }),
  );
  await act(async () => root.render(<View session="moving" revision={1} />));
  await act(async () => root.render(<View session="moving" revision={2} />));
  await act(async () => first.resolve(reply("old")));
  expect(latest.state?.version).toBe("latest");
  await act(async () => harnessNotice("moving"));
  expect(latest.state).toBeUndefined();
});
