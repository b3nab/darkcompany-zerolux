import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MessageText, pluginsFor } from "./components/message-text";

const render = (text: string) =>
  renderToStaticMarkup(<MessageText text={text} />);

test("messages render Markdown: tables, code, diagrams and the line breaks people type", () => {
  const table = render("| agent | state |\n|---|---|\n| maple | working |");
  expect(table).toMatch(/<table[^>]*>/);
  expect(table).toMatch(/<td[^>]*>maple<\/td>/);
  expect(render("**done** and `bun test`")).toMatch(
    /data-streamdown="strong">done<\/span>[\s\S]*<code[^>]*>bun test<\/code>/,
  );
  expect(render("```ts\nconst a = 1\n```")).toContain('data-language="ts"');
  expect(render("```mermaid\ngraph TD; A-->B\n```")).toContain(
    'data-language="mermaid"',
  );
  expect(render("line one\nline two")).toMatch(/line one<br\/>\s*line two/);
});

test("a message shows the words its author wrote, with nothing added to them", () => {
  const shown = (text: string) =>
    render(text)
      .replace(/<[^>]*>/g, "")
      .replace(/\s+/g, " ")
      .trim();
  // A link the page does not follow, an image from elsewhere and a file: their words stay.
  expect(
    shown(
      "[bad](javascript:alert(1)) ![shot](https://t.example/p.png) [file](file:///etc/passwd)",
    ),
  ).toBe("bad shot file");
});

test("links open the web in a new tab; anything else stays words", () => {
  const html = render(
    "[docs](https://example.com) <https://zerolux.dev> [mail](mailto:owner@example.com) [bad](javascript:alert(1)) [file](file:///etc/passwd)",
  );
  expect(html).toMatch(
    /<a[^>]*href="https:\/\/example.com\/"[^>]*rel="noopener noreferrer"[^>]*target="_blank"[^>]*>docs<\/a>/,
  );
  expect(html).toMatch(/<a[^>]*href="https:\/\/zerolux.dev\/"/);
  expect(html).toMatch(/<a[^>]*href="mailto:owner@example.com"/);
});

test("a table's cell breaks its lines where <br> says, grows with its rows, and other HTML stays the text it is", () => {
  const html = render(
    "| file | note |\n|---|---|\n| a.ts<br>b.ts<BR/>c.ts | one |\n\n`<br>` in code and <b>bold</b>",
  );
  const cell = /<td[^>]*>([\s\S]*?)<\/td>/.exec(html)![1]!;
  expect(cell.match(/<br\/?>/g)).toHaveLength(2);
  expect(cell).not.toContain("&lt;br");
  // In code it is the code it is; any other HTML is still shown as written.
  expect(html).toMatch(/<code[^>]*>&lt;br&gt;<\/code>/);
  expect(html).not.toMatch(/<b>/);
  expect(html).toContain("&lt;b&gt;");
  // The table is as tall as its rows: no box of its own to scroll inside.
  expect(html).not.toMatch(/max-height:\s*\d/);
});

test("in a table's cell a path may break after each slash, its words as they were written", () => {
  const html = render(
    "| file |\n|---|\n| `src/lib/a.ts` and docs/b.md and `C:\\work\\a.ts` |\n\nElsewhere src/lib/a.ts",
  );
  const cell = /<td[^>]*>([\s\S]*?)<\/td>/.exec(html)![1]!;
  expect(cell.match(/<wbr\/?>/g)).toHaveLength(5);
  expect(cell.replace(/<[^>]*>/g, "")).toBe(
    "src/lib/a.ts and docs/b.md and C:\\work\\a.ts",
  );
  // Only there: a path in a sentence is a sentence's word.
  expect(html.replace(cell, "")).not.toContain("<wbr");
});

test("a message never runs HTML nor loads images from elsewhere", () => {
  const html = render(
    'Can you <b>check</b> <script>alert(1)</script> <img src="https://t.example/p.png"> the test? ![x](https://t.example/p.png) ![d](data:image/png;base64,AAAA)',
  );
  expect(html).not.toMatch(/<script|<img|<b>/);
});

test("a document keeps Markdown's line breaks and draws only the images it finds", () => {
  const html = renderToStaticMarkup(
    <MessageText
      text={
        "line one\nline two\n\n![shot](media/one.png) ![far](https://t.example/p.png) ![gone](media/two.png)"
      }
      document={{
        image: (src, alt) =>
          src === "media/one.png" ? <img src="blob:shot" alt={alt} /> : null,
      }}
    />,
  );
  expect(html).not.toContain("<br/>");
  expect(html).toContain('<img src="blob:shot" alt="shot"/>');
  expect(html).not.toContain("t.example");
  expect(html.match(/<img/g)).toHaveLength(1);
});

test("highlighting and diagrams load for every fence CommonMark accepts, nested too", () => {
  expect(pluginsFor("plain **text** with `inline` code")).toEqual([]);
  expect(pluginsFor("```ts\nconst a = 1\n```")).toEqual(["code"]);
  for (const fence of [
    "```mermaid",
    "~~~mermaid",
    "``` mermaid",
    "   ~~~~ Mermaid",
    "> ```mermaid",
    "- ```mermaid",
    "1. ~~~mermaid",
  ])
    expect(pluginsFor(`intro\n${fence}\ngraph TD; A-->B\n`)).toEqual([
      "code",
      "mermaid",
    ]);
});
