import { afterEach, expect, test } from "bun:test";
import { act } from "react";
import { testWindow } from "./test-window";

testWindow();
const { createRoot } = await import("react-dom/client");
const { setKernelFetch, skillsRevision, useSessionCommands } =
  await import("@zerolux/chat");
let root: ReturnType<typeof createRoot> | undefined;

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
  setKernelFetch();
});

test("a session's commands are read again when one of its skills is turned on or off, and only then", async () => {
  const skills = [{ name: "deploy", on: true }];
  let reads = 0;
  setKernelFetch(async () => {
    reads++;
    return Response.json({
      commands: skills
        .filter((skill) => skill.on)
        .map((skill) => ({ name: skill.name, invoke: `$${skill.name}` })),
    });
  });
  let offered: string[] = [];
  function Box() {
    offered = useSessionCommands(
      "s1",
      undefined,
      skillsRevision(skills),
    ).commands.map((command) => command.invoke);
    return null;
  }
  root = createRoot(document.body.appendChild(document.createElement("div")));
  const draw = () => act(async () => root!.render(<Box />));
  await draw();
  expect(offered).toEqual(["$deploy"]);
  skills[0]!.on = false;
  await draw();
  expect(offered).toEqual([]);
  skills[0]!.on = true;
  await draw();
  expect(offered).toEqual(["$deploy"]);
  await draw();
  expect(reads).toBe(3);
});
