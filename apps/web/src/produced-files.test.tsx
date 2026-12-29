import { afterEach, expect, test } from "bun:test";
import { act } from "react";
import type { Produced, ProducedFile } from "@zerolux/chat";
import { testWindow } from "./test-window";

testWindow();
const { createRoot } = await import("react-dom/client");
const { MemoryRouter } = await import("react-router");
const { setKernelFetch } = await import("@zerolux/chat");
const { ProducedFiles } = await import("./Overview");

let root: ReturnType<typeof createRoot> | undefined;
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
  setKernelFetch();
});

const FOLDER = "/home/owner/app";
const file = (
  name: string,
  more: Partial<ProducedFile> = {},
): ProducedFile => ({
  path: `${FOLDER}/${name}`,
  change: "modified",
  at: 1,
  session_id: "s-aspen",
  folder: FOLDER,
  ...more,
});

let made = 0;
/** The files part of a session's overview, with what the kernel answers for it. */
async function part(answers: Record<string, Produced>, agent?: string) {
  const session = `s-aspen-${++made}`;
  const asked: string[] = [];
  const opened: string[] = [];
  setKernelFetch(async (url) => {
    const { pathname } = new URL(url, "https://fixture.example.test");
    const path = pathname.replace(/^\/api/, "");
    asked.push(path);
    const of = path.startsWith("/actors/") ? "agent" : "session";
    if (path.endsWith("/produced"))
      return Response.json({
        ...answers[of],
        files: answers[of]!.files.map((one) =>
          one.session_id === "s-aspen" ? { ...one, session_id: session } : one,
        ),
      });
    return Response.json({ extensions: [] });
  });
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root!.render(
      <MemoryRouter>
        <ProducedFiles
          session={session}
          agent={agent}
          revision={0}
          open={(path) => opened.push(path)}
        />
      </MemoryRouter>,
    ),
  );
  await act(async () => {});
  const lines = () =>
    [...document.querySelectorAll<HTMLElement>("[data-file]")].map(
      (line) => line.dataset.file!,
    );
  const press = (el: Element | null | undefined) =>
    act(async () => (el as HTMLElement).click());
  return { asked, opened, lines, press, session };
}

test("every file a session produced is reached, with how it changed and what the record missed", async () => {
  const files = [
    ...Array.from({ length: 11 }, (_, i) => file(`src/part-${i}.ts`)),
    file("gone.ts", { change: "deleted" }),
    file("new.ts", { change: "added" }),
    // Outside its folder there is nothing to open: its path is taken.
    file("x", { path: "/tmp/elsewhere.txt" }),
  ];
  const whole = await part({ session: { files, complete: false } });
  // The newest in sight, the rest a press away: none is left out.
  expect(whole.lines()).toHaveLength(8);
  await whole.press(document.querySelector("section button[aria-expanded]"));
  expect(whole.lines()).toEqual(files.map((one) => one.path));
  // How each changed is on its line.
  const changes = [
    ...document.querySelectorAll<HTMLElement>("[data-file] [data-change]"),
  ].map((mark) => mark.dataset.change);
  expect(changes).toEqual(files.map((one) => one.change));
  // The record did not hold everything: it says so.
  expect(document.querySelector("section [data-incomplete]")).not.toBeNull();
  // One of its folder opens; a deleted one, or one outside, does not.
  const line = (path: string) =>
    document.querySelector(`[data-file="${path}"]`)!;
  await whole.press(line(`${FOLDER}/new.ts`).querySelector("button"));
  expect(whole.opened).toEqual(["new.ts"]);
  expect(line(`${FOLDER}/gone.ts`).querySelector("button")).toBeNull();
  const outside = line("/tmp/elsewhere.txt").querySelectorAll("button");
  expect(outside).toHaveLength(1);
  await whole.press(outside[0]);
  expect(whole.opened).toEqual(["new.ts"]);
});

test("an agent's files are its session's or all its sessions', and a whole record says nothing more", async () => {
  const other = file("report.md", { session_id: "s-birch" });
  const both = await part(
    {
      session: { files: [file("a.ts")], complete: true },
      agent: { files: [file("a.ts"), other], complete: true },
    },
    "aspen",
  );
  expect(both.lines()).toEqual([`${FOLDER}/a.ts`]);
  expect(document.querySelector("section [data-incomplete]")).toBeNull();
  await both.press(document.querySelector("section button[aria-pressed]"));
  await act(async () => {});
  expect(both.asked).toContain("/actors/aspen/produced");
  expect(both.lines()).toEqual([`${FOLDER}/a.ts`, other.path]);
  // Another session's file is not this one's to open here.
  expect(
    document.querySelector(`[data-file="${other.path}"] button`),
  ).toBeNull();
  // With no agent there is one way only.
  await act(async () => root?.unmount());
  document.body.replaceChildren();
  await part({ session: { files: [file("a.ts")], complete: true } });
  expect(document.querySelector("section button[aria-pressed]")).toBeNull();
});

test("a session that wrote nothing leads to what its agent's others wrote, and says when its record missed something", async () => {
  const other = file("report.md", { session_id: "s-birch" });
  const none = await part(
    {
      session: { files: [], complete: true },
      agent: { files: [other], complete: true },
    },
    "aspen",
  );
  await none.press(document.querySelector("section button[aria-pressed]"));
  await act(async () => {});
  expect(none.lines()).toEqual([other.path]);
  await act(async () => root?.unmount());
  document.body.replaceChildren();
  await part({ session: { files: [], complete: false } });
  expect(document.querySelector("section [data-incomplete]")).not.toBeNull();
  await act(async () => root?.unmount());
  document.body.replaceChildren();
  // Alone, with nothing written and nothing missed, there is nothing to say.
  await part({ session: { files: [], complete: true } });
  expect(document.querySelector("section")).toBeNull();
});
