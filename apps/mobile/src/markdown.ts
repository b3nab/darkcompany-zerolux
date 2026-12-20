export type Segment =
  | { kind: "markdown" | "mermaid"; text: string }
  /** An image on a line of its own, at the address `picture` gave. */
  | { kind: "image"; text: string; alt: string };

const MERMAID =
  /^(?: {0,3})(`{3,}|~{3,}) *mermaid[^\n]*\n([\s\S]*?)\n(?: {0,3})\1[ \t]*$/gim;
const IMAGE = /!\[([^\]]*)\]\([^)]*\)/g;
const IMAGE_LINE = /^ {0,3}!\[([^\]]*)\]\(<?([^)\s>]+)>?[^)]*\) *$/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const INLINE_CODE = /(`+)[\s\S]*?[^`]\1(?!`)/g;
const LINK = /!?\[[^\]]*\]\(\s*(<[^>]*>|[^)\s]+)(?:\s+"[^"]*")?\s*\)/g;
/** A line break written where Markdown has none of its own, as in a table's cell. */
const BREAK = /<br\s*\/?>/gi;
/** The character that breaks a line where it is, within its paragraph or its cell. */
export const LINE = "\u2028";

/**
 * Chat text as the author wrote it: Markdown with tables, code, links and lists, and Mermaid
 * diagrams drawn. An image becomes its alt text; code stays exactly as written. With
 * `picture`, an image on a line of its own shows where `picture` says, if it says.
 * `<br>` is the line break it means, written as `line`: the one piece of HTML that is not
 * shown as the text it is written with.
 */
export function segments(
  text: string,
  picture?: (src: string) => string | undefined,
  line = LINE,
): Segment[] {
  const result: Segment[] = [];
  const markdown = (part: string) =>
    result.push(...pictures(part, picture, line));
  let last = 0;
  for (const match of text.matchAll(MERMAID)) {
    const start = match.index ?? 0;
    if (start > last) markdown(text.slice(last, start));
    result.push({ kind: "mermaid", text: match[2] ?? "" });
    last = start + match[0].length;
  }
  if (last < text.length) markdown(text.slice(last));
  return result.filter((s) => s.text.trim() !== "");
}

/** Markdown's prose, and its images on lines of their own where `picture` shows them. */
function pictures(
  text: string,
  picture: ((src: string) => string | undefined) | undefined,
  line: string,
): Segment[] {
  if (!picture) return [{ kind: "markdown", text: prose(text, line) }];
  const out: Segment[] = [];
  let lines: string[] = [];
  let fence: string | undefined;
  const flush = () => {
    if (lines.length)
      out.push({ kind: "markdown", text: prose(lines.join("\n"), line) });
    lines = [];
  };
  for (const line of text.split("\n")) {
    const marker = FENCE.exec(line)?.[1];
    if (fence) {
      if (marker?.[0] === fence[0] && marker.length >= fence.length)
        fence = undefined;
    } else if (marker) fence = marker;
    else {
      const image = IMAGE_LINE.exec(line);
      const url = image && picture(image[2]!);
      if (url) {
        flush();
        out.push({ kind: "image", text: url, alt: image[1] ?? "" });
        continue;
      }
    }
    lines.push(line);
  }
  flush();
  return out;
}

/**
 * The prose of Markdown, outside fenced and inline code: images become their alt text, and
 * `||`, which the renderer always reads as a spoiler that hides text, stays two bars, as a
 * person or an agent means it ("a || b"). Table rows keep theirs: there they divide cells.
 * `<br>` becomes `breaks`.
 */
function prose(text: string, breaks: string) {
  let fence: string | undefined;
  return text
    .split("\n")
    .map((line) => {
      const marker = FENCE.exec(line)?.[1];
      if (fence) {
        if (marker?.[0] === fence[0] && marker.length >= fence.length)
          fence = undefined;
        return line;
      }
      if (marker) {
        fence = marker;
        return line;
      }
      const row = line.trimStart().startsWith("|");
      let out = "";
      let last = 0;
      for (const code of line.matchAll(INLINE_CODE)) {
        out += words(line.slice(last, code.index), row, breaks) + code[0];
        last = (code.index ?? 0) + code[0].length;
      }
      return out + words(line.slice(last), row, breaks);
    })
    .join("\n");
}

const words = (text: string, row: boolean, breaks: string) => {
  const shown = text
    .replace(IMAGE, (_, alt: string) => `[image: ${alt || "image"}]`)
    .replace(BREAK, breaks);
  return row ? shown : shown.replaceAll("||", "\\|\\|");
};

/** The addresses Markdown links to or shows, outside its code, in order. */
export function hrefs(text: string): string[] {
  const out: string[] = [];
  let fence: string | undefined;
  for (const line of text.split("\n")) {
    const marker = FENCE.exec(line)?.[1];
    if (fence) {
      if (marker?.[0] === fence[0] && marker.length >= fence.length)
        fence = undefined;
      continue;
    }
    if (marker) {
      fence = marker;
      continue;
    }
    for (const link of line.replace(INLINE_CODE, "").matchAll(LINK))
      out.push(link[1]!);
  }
  return out;
}
