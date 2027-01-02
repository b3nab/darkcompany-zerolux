import { useEffect, useRef } from "react";
import { useTalk, useTalks } from "@zerolux/chat";

/**
 * Marks in the conversation what is being read, without touching what is drawn: the sentence,
 * or, with `lights`, what of it and after it is still to be said, which waits faint for its
 * turn. Where the browser cannot, the row alone says it.
 */
export function useReadMark(
  session: string,
  pane: () => Element | null,
  lights = false,
  /** Said elsewhere, large: here it is not marked too. */
  off = false,
) {
  const talk = useTalk();
  const talks = useTalks();
  const words =
    !off && talk?.session === session && talk.turn === "speaking"
      ? talk.words
      : undefined;
  const at = useRef(pane);
  at.current = pane;
  useEffect(() => {
    const marks = globalThis.CSS?.highlights;
    if (!marks || !words || !talks) return;
    const mark = () => {
      const root = at.current();
      const found = root && rangeOf(root, words);
      if (!found) return;
      if (!lights) return void marks.set("read", new Highlight(found));
      // From the word being said to the end of its paragraph.
      const said = Math.floor(talks.progress() * words.length);
      const next = words.indexOf(" ", said);
      const rest = next < 0 ? found.cloneRange() : rangeOf(root, words, next);
      if (!rest) return;
      if (next < 0) rest.collapse(false);
      const block =
        found.startContainer.parentElement?.closest("p,li,h1,h2,h3");
      if (block) rest.setEnd(block, block.childNodes.length);
      marks.set("unread", new Highlight(rest));
    };
    mark();
    // Its words may still be on their way to the page.
    const timer = setInterval(mark, lights ? 60 : 250);
    return () => {
      clearInterval(timer);
      marks.delete("read");
      marks.delete("unread");
    };
  }, [words, lights, talks]);
}

/** Where `words` are last in what `root` shows, whatever elements they are split in. */
function rangeOf(root: Element, words: string, skip = 0) {
  const nodes: [Text, number][] = [];
  let all = "";
  // In the conversation alone: the talk's own row has them too.
  const walk = document.createTreeWalker(
    root,
    NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT,
    (node) =>
      node instanceof Element
        ? node.matches("[data-talk],[data-talk-turn],[id^=talk-]")
          ? NodeFilter.FILTER_REJECT
          : NodeFilter.FILTER_SKIP
        : NodeFilter.FILTER_ACCEPT,
  );
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    nodes.push([node as Text, all.length]);
    all += node.nodeValue;
  }
  const from = all.lastIndexOf(words);
  if (from < 0) return undefined;
  const place = (index: number): [Text, number] => {
    const [node, start] = nodes.findLast(([, start]) => start <= index)!;
    return [node, index - start];
  };
  const range = new Range();
  range.setStart(...place(from + skip));
  const [last, offset] = place(from + words.length - 1);
  range.setEnd(last, offset + 1);
  return range;
}
