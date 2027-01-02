import { useEffect, useRef } from "react";
import type { RefObject } from "react";
import { useInUse } from "./strip";

/**
 * A composer that takes the keyboard. Opening it puts you in its box where a keyboard is at
 * hand; a touch screen keeps its keyboard down until you tap. Clicks keep doing what they do,
 * selecting text included; what you type or paste elsewhere on the page lands in the box, as
 * in Element and Mattermost: focus moves on keydown, before the character is written.
 */
export function useTypeInto(
  box: RefObject<HTMLTextAreaElement | null>,
  /** What is open, as the chat or the session: opening another focuses again. */
  opened: string,
  enabled = true,
  /** Opening it puts one in its box: not in one that is a line until it is written to. */
  takes = true,
) {
  const inUse = useRef(true);
  inUse.current = useInUse();
  useEffect(() => {
    if (!enabled || !matchMedia("(pointer: fine)").matches) return;
    if (takes && document.activeElement === document.body)
      box.current?.focus({ preventScroll: true });
    const keys = (event: KeyboardEvent) => {
      // Of two composers in sight, the one on the side in use.
      if (!inUse.current || event.defaultPrevented || event.isComposing) return;
      const paste =
        (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "v";
      const typed =
        (event.key.length === 1 || event.key === "Dead") &&
        !event.metaKey &&
        !event.ctrlKey;
      if (!paste && !typed) return;
      // Another field, or a dialog, keeps its keys; Space presses the control it is on.
      const at = document.activeElement;
      if (
        at?.closest(
          "input, textarea, select, [contenteditable=true], [role=dialog], [role=menu], [role=listbox]",
        ) ||
        (event.key === " " && at?.closest("button, a, summary, [role]"))
      )
        return;
      box.current?.focus({ preventScroll: true });
    };
    document.addEventListener("keydown", keys);
    return () => document.removeEventListener("keydown", keys);
  }, [box, opened, enabled, takes]);
}
