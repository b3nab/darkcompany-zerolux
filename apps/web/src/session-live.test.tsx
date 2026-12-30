import { beforeEach, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { LiveItem, SessionBlock } from "@zerolux/chat";
import { LiveItems, SessionBlocks } from "@/components/session-blocks";
import { setDensity } from "@/components/density";

// Each tool in its card, as the wider densities draw it.
beforeEach(() => setDensity("normal"));

// A Codex script (its code mode) running, and a command it runs printing now: as the
// Console gets them, the script from the record and the command from its live output.
const script: SessionBlock = {
  key: "100.0",
  time: null,
  kind: "tool",
  id: "call_fixture_1",
  name: "exec",
  input:
    'await tools.exec_command({ cmd: "for i in 1 2 3; do echo step-$i; done" });',
};
const command = "for i in 1 2 3; do echo nested-$i; sleep 1; done";
const printing: LiveItem = {
  id: "exec-77fe9c38-2efc-4ed8-945e-71c953cd2934",
  kind: "output",
  text: "nested-1\nnested-2\n",
  tool: { name: "exec_command", input: { cmd: command, workdir: "/w" } },
};

/** Each tool's row of what is drawn, as one piece of markup: rows follow each other. */
const rows = (markup: string) => markup.split('data-state="').slice(1);

test("a command a script runs prints in its own row, named by its command, in the script's card", () => {
  const markup = renderToStaticMarkup(
    <SessionBlocks
      blocks={[script]}
      live={[{ ...printing, within: script.id }]}
    />,
  );
  const drawn = rows(markup);
  expect(drawn).toHaveLength(2);
  const [own, nested] = drawn as [string, string];
  expect(own).not.toContain("nested-2");
  expect(nested).toContain(command);
  expect(nested).toContain("<pre");
  expect(nested).toContain("nested-1\nnested-2");
  // Never apart from a tool: nothing it prints is drawn outside a row.
  expect(markup.split('data-state="')[0]).not.toContain("nested-1");
});

test("a recorded tool prints in its own row", () => {
  const call: SessionBlock = {
    ...script,
    id: printing.id,
    name: "exec_command",
    input: { cmd: command },
  };
  const markup = renderToStaticMarkup(
    <SessionBlocks blocks={[call]} live={[{ ...printing, within: call.id }]} />,
  );
  const drawn = rows(markup);
  expect(drawn).toHaveLength(1);
  expect(drawn[0]).toContain(command);
  expect(drawn[0]).toContain("nested-1\nnested-2");
});

test("a tool the record does not show yet is drawn as that tool, with what it prints", () => {
  const second: LiveItem = {
    ...printing,
    id: "exec-2",
    text: "other\n",
    tool: { name: "exec_command", input: { cmd: "make test" } },
  };
  const markup = renderToStaticMarkup(<LiveItems items={[printing, second]} />);
  const drawn = rows(markup);
  expect(drawn).toHaveLength(2);
  expect(drawn[0]).toContain(command);
  expect(drawn[0]).toContain("nested-1\nnested-2");
  expect(drawn[1]).toContain("make test");
  expect(drawn[1]).toContain("other");
  expect(markup.split('data-state="')[0]).not.toContain("nested-1");
});

test("all a tool has printed so far is there to read, not only its last lines", () => {
  const long: LiveItem = {
    ...printing,
    text: Array.from({ length: 100 }, (_, n) => `line-${n}`).join("\n"),
  };
  const markup = renderToStaticMarkup(<LiveItems items={[long]} />);
  expect(markup).toContain("line-0\n");
  expect(markup).toContain("line-99");
});
