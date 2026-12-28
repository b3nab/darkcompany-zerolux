import { PreviewCard as PreviewCardPrimitive } from "@base-ui/react/preview-card";
import { cn } from "cn";

const PreviewCard = PreviewCardPrimitive.Root;
const PreviewCardTrigger = PreviewCardPrimitive.Trigger;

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
  return (
    <PreviewCardPrimitive.Portal>
      <PreviewCardPrimitive.Positioner
        side={side}
        align={align}
        sideOffset={sideOffset}
        className="isolate z-50"
      >
        <PreviewCardPrimitive.Popup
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
