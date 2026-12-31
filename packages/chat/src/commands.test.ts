import { expect, test } from "bun:test";
import { commandsFor, typedText } from "./commands";
import type { SessionCommands } from "./commands";

const own = (name: string) => ({
  name,
  invoke: `/${name}`,
  description: "",
});
const session: SessionCommands = {
  commands: [
    { ...own("reload"), runs: true },
    { ...own("compact"), hint: "what to keep", runs: true },
    { ...own("model"), hint: "model", does: "model", runs: true },
    { ...own("name"), hint: "name", does: "rename" },
    { ...own("new"), does: "new" },
    // The harness's own: it runs them.
    own("review"),
    { name: "deploy", invoke: "$deploy", description: "" },
  ],
  elsewhere: ["quit"],
};
const read = (text: string) => typedText(text, session);

test("a command is run or opened by what follows it; all else goes to the session as words", () => {
  expect(read(" /reload ")).toEqual({ kind: "run", text: "/reload" });
  // The phone's keyboard may capitalize the first letter.
  expect(read("/Compact  keep the plan \n")).toEqual({
    kind: "run",
    text: "/compact keep the plan",
  });
  expect(read("/model")).toEqual({ kind: "open", does: "model", args: "" });
  expect(read("/model gpt-6")).toEqual({ kind: "run", text: "/model gpt-6" });
  expect(read("/name Plans")).toEqual({
    kind: "open",
    does: "rename",
    args: "Plans",
  });
  expect(read("/quit")).toEqual({ kind: "elsewhere", name: "quit" });
  // The harness runs what it offers.
  expect(read("/Review main")).toEqual({ kind: "words", text: "/review main" });
  // A command that takes nothing begins a sentence, as an unknown one.
  for (const text of [
    "/new ideas for the page",
    "/quit is broken",
    "/tmp is full",
    "please /reload",
    "/compacting",
    "/",
  ])
    expect(read(text)).toEqual({ kind: "words", text });
  // Before they are read, the kernel knows them.
  expect(typedText("/reload", { commands: [], elsewhere: [] })).toEqual({
    kind: "words",
    text: "/reload",
  });
});

test("the menu offers the session's commands by what is typed", () => {
  const offered = (text: string) =>
    commandsFor(text, session.commands).map((c) => c.invoke);
  expect(offered("/re")).toEqual(["/reload", "/review"]);
  expect(offered("$")).toEqual(["$deploy"]);
  expect(offered("/x")).toEqual([]);
  expect(offered("/compact now")).toEqual([]);
  expect(offered("compact")).toEqual([]);
});
