import { useEffect, useMemo, useRef, useState } from "react";
import { ImageOffIcon } from "lucide-react";
import { useOpen } from "@zerolux/ui";
import type { HtmlProps } from "@zerolux/ui";
import { emailDocument } from "@zerolux/ui/host";
import type { EmailLook } from "@zerolux/ui/host";
import { cn } from "cn";
import { useTheme } from "./theme";
import { Button } from "@/components/ui/button";

/** The theme's colors as the page has them now, for a message that brings none. */
function themeLook(scheme: "light" | "dark"): EmailLook {
  const style = getComputedStyle(document.documentElement);
  const token = (name: string) => style.getPropertyValue(name).trim();
  return {
    scheme,
    text: token("--color-foreground"),
    muted: token("--color-muted-foreground"),
    link: token("--color-agent-foreground"),
    line: token("--color-border"),
    font: `${token("--font-sans") || "system-ui"}, system-ui, sans-serif`,
  };
}

/**
 * An email's HTML in a frame of its own that runs nothing (no script, form or navigation),
 * read by this page only to size it and to take its links. As tall as what it shows; wider
 * than its place, it is shown smaller, as a phone shows a newsletter.
 */
export function Html({ html, allowRemote, onAllowRemote, onLink }: HtmlProps) {
  const { theme, resolved } = useTheme();
  const open = useOpen();
  const look = useMemo(
    () => themeLook(resolved),
    // The colors change with the theme and its light.
    [theme, resolved],
  );
  const shown = useMemo(
    () => emailDocument(html, { allowRemote, look }),
    [html, allowRemote, look],
  );
  const place = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0, scale: 1 });
  // Whoever presses a link: the view, else the device's browser.
  const pressed = useRef(onLink);
  pressed.current = onLink;

  useEffect(() => {
    const element = frame.current;
    const box = place.current;
    if (!element || !box) return;
    let frameId = 0;
    // Measured on the next frame, once what changed is laid out.
    const later = () => {
      cancelAnimationFrame(frameId);
      frameId = requestAnimationFrame(measure);
    };
    const measure = () => {
      const doc = element.contentDocument;
      if (!doc?.body) return;
      const room = box.clientWidth;
      // Its natural width: as wide as its place, or as its widest table.
      element.style.width = `${room}px`;
      const width = Math.max(room, doc.documentElement.scrollWidth);
      element.style.width = `${width}px`;
      // To its body's end, the margins of what it opens with included.
      const height = Math.ceil(doc.body.getBoundingClientRect().bottom);
      const scale = room ? Math.min(1, room / width) : 1;
      setSize((was) =>
        was.width === width && was.height === height && was.scale === scale
          ? was
          : { width, height, scale },
      );
    };
    const click = (event: MouseEvent) => {
      const link = (event.target as Element | null)?.closest?.("a[href]");
      if (!link) return;
      const href = link.getAttribute("href") ?? "";
      if (href.startsWith("#")) return;
      event.preventDefault();
      const url = (link as HTMLAnchorElement).href;
      if (pressed.current) pressed.current(url);
      else open(url).catch(() => {});
    };
    const loaded = () => {
      const doc = element.contentDocument;
      if (!doc) return;
      doc.addEventListener("click", click);
      // What changes its height comes from inside it: images that arrive, quotes that open,
      // its fonts.
      doc.addEventListener("load", later, true);
      doc.addEventListener("toggle", later, true);
      void doc.fonts?.ready.then(later);
      measure();
    };
    // Its place watched for its width only: the height is the message's own.
    let seen = box.clientWidth;
    const watching = new ResizeObserver(() => {
      if (box.clientWidth === seen) return;
      seen = box.clientWidth;
      later();
    });
    watching.observe(box);
    element.addEventListener("load", loaded);
    if (element.contentDocument?.readyState === "complete") loaded();
    return () => {
      element.removeEventListener("load", loaded);
      element.contentDocument?.removeEventListener("click", click);
      watching.disconnect();
      cancelAnimationFrame(frameId);
    };
  }, [shown, open]);

  const held = !allowRemote && shown.remote > 0 && onAllowRemote;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {held && (
        <div className="flex items-center gap-2 rounded-md bg-accent/60 py-1 pr-1 pl-2.5 text-xs text-muted-foreground">
          <ImageOffIcon aria-hidden className="size-3.5 shrink-0" />
          <span className="flex-1">Remote images hidden</span>
          <Button size="xs" variant="ghost" onClick={onAllowRemote}>
            Load images
          </Button>
        </div>
      )}
      <div
        ref={place}
        style={{ height: size.height * size.scale || undefined }}
        className={cn(
          "relative min-w-0 overflow-hidden",
          // A designed message on the light page it was made for, framed in the theme.
          shown.designed && "rounded-lg ring-1 ring-border",
        )}
      >
        <iframe
          ref={frame}
          title="Message"
          // Same origin so this page can size it and take its links; no scripts run in it.
          sandbox="allow-same-origin"
          srcDoc={shown.html}
          scrolling="no"
          style={{
            height: size.height || 0,
            transform: size.scale < 1 ? `scale(${size.scale})` : undefined,
            colorScheme: shown.designed ? "light" : resolved,
          }}
          className="block max-w-none origin-top-left border-0 bg-transparent"
        />
      </div>
    </div>
  );
}
