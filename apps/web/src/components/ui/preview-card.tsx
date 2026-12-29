import { PreviewCard as PreviewCardPrimitive } from "@base-ui/react/preview-card";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { cn } from "cn";

const Opener = createContext<HTMLElement | null>(null);

function PreviewCard({ children }: { children: ReactNode }) {
  const [opener, setOpener] = useState<HTMLElement | null>(null);
  return (
    <PreviewCardPrimitive.Root
      onOpenChange={(open, { trigger }) =>
        setOpener(open && trigger instanceof HTMLElement ? trigger : null)
      }
    >
      <Opener value={opener}>{children}</Opener>
    </PreviewCardPrimitive.Root>
  );
}

const PreviewCardTrigger = PreviewCardPrimitive.Trigger;
const actions = "button:not(:disabled), a[href]";

function PreviewCardContent({
  className,
  side = "bottom",
  align = "center",
  sideOffset = 6,
  ...props
}: PreviewCardPrimitive.Popup.Props &
  Pick<
    PreviewCardPrimitive.Positioner.Props,
    "side" | "align" | "sideOffset"
  >) {
  const opener = useContext(Opener);
  const popup = useRef<HTMLDivElement>(null);
  // Put actions in a portalled preview directly after the row in keyboard order.
  useEffect(() => {
    if (!opener) return;
    const enter = (event: KeyboardEvent) => {
      if (
        event.key !== "Tab" ||
        event.shiftKey ||
        event.ctrlKey ||
        event.defaultPrevented
      )
        return;
      const first = popup.current?.querySelector<HTMLElement>(actions);
      if (!first) return;
      event.preventDefault();
      first.focus();
    };
    opener.addEventListener("keydown", enter);
    return () => opener.removeEventListener("keydown", enter);
  }, [opener]);
  return (
    <PreviewCardPrimitive.Portal>
      <PreviewCardPrimitive.Positioner
        side={side}
        align={align}
        sideOffset={sideOffset}
        className="isolate z-50"
      >
        <PreviewCardPrimitive.Popup
          ref={popup}
          onKeyDown={(event) => {
            if (event.key === "Escape") return opener?.focus();
            if (event.key !== "Tab" || event.ctrlKey || event.defaultPrevented)
              return;
            const all = event.currentTarget.querySelectorAll(actions);
            if (event.target !== all[event.shiftKey ? 0 : all.length - 1])
              return;
            // Going forward, let Tab carry on to the next control after the row.
            if (event.shiftKey) event.preventDefault();
            opener?.focus();
          }}
          data-slot="preview-card-content"
          className={cn(
            "w-72 origin-(--transform-origin) rounded-xl bg-popover p-3 text-sm text-popover-foreground shadow-[0_12px_40px_-12px_rgb(0_0_0/.3)] ring-1 ring-border outline-hidden transition-[opacity,transform] duration-150 data-ending-style:opacity-0 data-starting-style:-translate-x-1 data-starting-style:opacity-0",
            className,
          )}
          {...props}
        />
      </PreviewCardPrimitive.Positioner>
    </PreviewCardPrimitive.Portal>
  );
}

export { PreviewCard, PreviewCardContent, PreviewCardTrigger };
