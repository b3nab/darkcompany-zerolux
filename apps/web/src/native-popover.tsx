import { useLayoutEffect } from "react";
import { Popover } from "@base-ui/react/popover";
import type { PopoverProps } from "@zerolux/ui";
import { useModalFocus } from "@/components/ui/modal-focus";
import { cn } from "cn";

/** Where a Popover with nothing in sight to point at shows: the top of the window, centered. */
const TOP = {
  getBoundingClientRect: () => {
    const x = window.innerWidth / 2;
    return new DOMRect(x, 72, 0, 0);
  },
};

/** The element a view names `anchor` that is in sight: a tab out of sight may hold another. */
function anchored(name: string): Element | null {
  const named = document.querySelectorAll(
    `[data-anchor="${CSS.escape(name)}"]`,
  );
  for (const element of named)
    if (element.getClientRects().length) return element;
  return null;
}

function Popup(props: Popover.Popup.Props) {
  return <Popover.Popup {...useModalFocus()} {...props} />;
}

/**
 * A Popover on a computer: under a button it points at, along its start, as a menu opens;
 * beside anything else it points at, as an event's details; else at the top of the window.
 * Modal, so the press that closes it lands nowhere else, as a calendar's popover lets go of
 * the grid.
 */
export function AnchoredPopover({
  open,
  onClose,
  anchor,
  title,
  children,
}: PopoverProps) {
  // What it points at comes into sight first, as an event pressed elsewhere scrolled away.
  useLayoutEffect(() => {
    if (open && anchor)
      anchored(anchor)?.scrollIntoView?.({ block: "nearest" });
  }, [open, anchor]);
  const under =
    open && !!anchor && anchored(anchor)?.tagName.toLowerCase() === "button";
  return (
    <Popover.Root open={open} modal onOpenChange={(next) => !next && onClose()}>
      <Popover.Portal>
        <Popover.Positioner
          // Found again as the view draws: an event's block is a new element after a reload.
          anchor={() => (anchor ? anchored(anchor) : null) ?? TOP}
          side={anchor && !under ? "right" : "bottom"}
          align={anchor ? "start" : "center"}
          sideOffset={8}
          collisionPadding={12}
          className="isolate z-50"
        >
          <Popup
            aria-label={title}
            initialFocus
            // With nothing to point at it is a quick entry along the top: wider.
            className={cn(
              anchor ? "w-[22.5rem]" : "w-[30rem]",
              "flex max-h-[min(36rem,var(--available-height))] origin-(--transform-origin) flex-col gap-3 overflow-y-auto rounded-xl bg-popover p-4 text-sm backdrop-blur-2xl backdrop-saturate-150 text-popover-foreground shadow-2xl ring-1 ring-foreground/10 outline-hidden duration-100 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95",
            )}
          >
            {children}
            {/* Read aloud, so touch screen readers have a way out. */}
            <Popover.Close className="sr-only">Close</Popover.Close>
          </Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
