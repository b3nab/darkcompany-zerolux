import { useLayoutEffect, useRef } from "react";

// What had the focus in a node taken out, until it is put back in the same commit.
const focusIn = new WeakMap<Node, HTMLElement>();
// Where what scrolls in a node stood when last seen, until it is seen again.
const scrolled = new WeakMap<Node, [Element, number, number][]>();

// One that only holds what is in it has no box of its own.
const seen = (node: Element) =>
  [node, ...node.children].some((one) => one.getClientRects().length > 0);

/**
 * Puts here a node that React draws into from elsewhere, a portal's container: what is drawn in
 * it stays as it is wherever the node goes, and what had the focus in it keeps it. What
 * scrolls in it is found where it was left, once it shows again.
 */
export function Attach({ node }: { node: HTMLElement }) {
  const at = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const here = at.current!;
    const focused = focusIn.get(node);
    focusIn.delete(node);
    here.append(node);
    if (focused?.isConnected && document.activeElement !== focused)
      focused.focus({ preventScroll: true });
    const stood = scrolled.get(node);
    if (stood && seen(node)) {
      scrolled.delete(node);
      for (const [one, top, left] of stood)
        if (node.contains(one)) {
          one.scrollTop = top;
          one.scrollLeft = left;
        }
    }
    return () => {
      const active = document.activeElement;
      if (active instanceof HTMLElement && node.contains(active)) {
        focusIn.set(node, active);
        // Put back only by where it goes in the same change.
        queueMicrotask(() => focusIn.delete(node));
      }
      if (seen(node))
        scrolled.set(
          node,
          [node, ...node.querySelectorAll("*")]
            .filter((one) => one.scrollTop || one.scrollLeft)
            .map((one) => [one, one.scrollTop, one.scrollLeft]),
        );
      if (node.parentNode === here) here.removeChild(node);
    };
  }, [node]);
  return <div ref={at} className="contents" />;
}
