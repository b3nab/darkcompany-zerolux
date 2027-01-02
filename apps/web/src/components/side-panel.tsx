import { useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@/components/ui/resizable";

/**
 * The panel's width in pixels, kept in this browser: a width kept as a share of the window
 * would change with the window. Without storage it lasts until the page reloads.
 */
export function useWidth(id: string, size: number) {
  const key = `zerolux-panel-${id}`;
  const [kept, setKept] = useState(() => {
    try {
      const stored = Number(localStorage.getItem(key) ?? NaN);
      return Number.isFinite(stored) ? stored : size;
    } catch {
      return size;
    }
  });
  const width = useRef(kept);
  return {
    kept,
    resized: (pixels: number) => {
      width.current = pixels;
    },
    keep: () => {
      const pixels = Math.round(width.current);
      setKept(pixels);
      try {
        localStorage.setItem(key, String(pixels));
      } catch {
        // Nothing to keep it in.
      }
    },
  };
}

/** A list on the left, resized from its edge or with the arrow keys. */
export function useColumn(
  id: string,
  initial: number,
  min: number,
  max: number,
) {
  const width = useWidth(id, initial);
  const [dragged, setDragged] = useState<number>();
  const offset = useRef(0);
  const clamp = (pixels: number) => Math.min(max, Math.max(min, pixels));
  const drawn = dragged ?? clamp(width.kept);
  return {
    drawn,
    handle: {
      role: "separator",
      "aria-orientation": "vertical",
      "aria-valuemin": min,
      "aria-valuemax": max,
      "aria-valuenow": drawn,
      tabIndex: 0,
      onPointerDown(event: React.PointerEvent<HTMLDivElement>) {
        offset.current = event.clientX - drawn;
        event.currentTarget.setPointerCapture(event.pointerId);
      },
      onPointerMove(event: React.PointerEvent<HTMLDivElement>) {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
        const next = clamp(event.clientX - offset.current);
        width.resized(next);
        setDragged(next);
      },
      onLostPointerCapture() {
        width.keep();
        setDragged(undefined);
      },
      onKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
        const next = {
          ArrowLeft: drawn - 16,
          ArrowRight: drawn + 16,
          Home: min,
          End: max,
        }[event.key];
        if (next === undefined) return;
        event.preventDefault();
        width.resized(clamp(next));
        width.keep();
      },
    } as const,
  };
}

/**
 * A page with a panel beside it that you drag wider or narrower; each page remembers its width.
 * The panel sits on the right, or on the left (`side="start"`) as a list beside what it opens.
 * A `collapsible` panel closes when dragged past its narrowest, and opens when dragged back.
 * When the screen is too narrow (`wide` false) the page keeps its own layout: `className` lays
 * out the content and the panel as before. On a wide screen the content stays mounted while the
 * panel comes and goes, so it keeps its scroll and focus.
 */
export function SidePanel({
  id,
  wide,
  panel,
  side = "end",
  size,
  min,
  max,
  collapsible,
  onCollapsed,
  className,
  children,
}: {
  id: string;
  wide: boolean;
  panel: ReactNode;
  side?: "start" | "end";
  /** The panel's width in pixels: at first, and the narrowest and widest you can drag it to. */
  size: number;
  min: number;
  max: number;
  collapsible?: boolean;
  /** Told when the panel closes and when it opens again. */
  onCollapsed?: (collapsed: boolean) => void;
  className?: string;
  children: ReactNode;
}) {
  const width = useWidth(id, size);
  // Its own, not the kind's: the sizes are kept by it, and two of a kind in tabs or side by
  // side would take each other's, one with a panel and one without, and break.
  const group = useId();
  if (!wide)
    return (
      <div className={className}>
        {children}
        {panel}
      </div>
    );
  const content = (
    <ResizablePanel
      key="content"
      id={`${group}content`}
      minSize={360}
      className="flex min-h-0 min-w-0 flex-col"
    >
      {children}
    </ResizablePanel>
  );
  const aside = panel
    ? [
        <ResizablePanel
          key="panel"
          id={`${group}panel`}
          defaultSize={width.kept}
          minSize={min}
          maxSize={max}
          collapsible={collapsible}
          onResize={(size) => {
            width.resized(size.inPixels);
            onCollapsed?.(size.inPixels < 1);
          }}
          groupResizeBehavior="preserve-pixel-size"
          className="flex min-h-0 flex-col"
        >
          {panel}
        </ResizablePanel>,
        <ResizableHandle key="handle" aria-label="Panel width" />,
      ]
    : [];
  return (
    <ResizablePanelGroup
      id={group}
      onLayoutChanged={width.keep}
      className="min-h-0 flex-1"
    >
      {side === "start" ? [...aside, content] : [content, ...aside.reverse()]}
    </ResizablePanelGroup>
  );
}
