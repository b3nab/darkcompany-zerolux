"use dom";
import { useEffect, useMemo, useRef, useState } from "react";
import type { DOMProps } from "expo/dom";
// By path: this page is bundled apart from the app and needs only the pure helper.
import { emailDocument, emailHeight } from "../../../packages/ui/src/html";
import type { EmailLook } from "../../../packages/ui/src/html";

/**
 * An email's HTML, made safe by the kit's own rules, in a frame of its own that runs nothing
 * (no script, form or navigation): read by this page only to size it and to take its links.
 * Wider than the phone, it is shown smaller, as a phone shows a newsletter.
 */
export default function EmailFrame({
  html,
  allowRemote,
  look,
  onLink,
  onShown,
}: {
  html: string;
  allowRemote: boolean;
  look: EmailLook;
  /** A link pressed, by its whole address. */
  onLink: (url: string) => Promise<void>;
  /** How tall it is, what from the web it held back, and whether it paints itself. */
  onShown: (shown: {
    height: number;
    remote: number;
    designed: boolean;
  }) => Promise<void>;
  dom?: DOMProps;
}) {
  const shown = useMemo(
    () => emailDocument(html, { allowRemote, look }),
    [html, allowRemote, look],
  );
  const frame = useRef<HTMLIFrameElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0, scale: 1 });
  const told = useRef("");
  // The callbacks of the latest render, for listeners set up once per document.
  const latest = useRef({ onLink, onShown });
  latest.current = { onLink, onShown };

  // This page is the frame's place: nothing of its own around it.
  useEffect(() => {
    document.documentElement.style.background = "transparent";
    document.body.style.margin = "0";
    document.body.style.background = "transparent";
  }, []);

  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    let frameId = 0;
    const later = () => {
      cancelAnimationFrame(frameId);
      frameId = requestAnimationFrame(measure);
    };
    function measure() {
      const doc = element!.contentDocument;
      if (!doc?.body) return;
      const room = document.body.clientWidth;
      element!.style.width = `${room}px`;
      const width = Math.max(room, doc.documentElement.scrollWidth);
      element!.style.width = `${width}px`;
      // To the end of all it draws, however its page is made.
      const height = emailHeight(element!);
      const scale = room ? Math.min(1, room / width) : 1;
      setSize((was) =>
        was.width === width && was.height === height && was.scale === scale
          ? was
          : { width, height, scale },
      );
      const said = JSON.stringify([
        Math.ceil(height * scale),
        shown.remote,
        shown.designed,
      ]);
      if (said !== told.current) {
        told.current = said;
        void latest.current.onShown({
          height: Math.ceil(height * scale),
          remote: shown.remote,
          designed: shown.designed,
        });
      }
    }
    // What a press lands on, found from this page: a phone's web view hands none of the
    // frame's own events to this page while nothing in the frame may run.
    const press = (event: MouseEvent) => {
      const doc = element.contentDocument;
      if (!doc) return;
      const box = element.getBoundingClientRect();
      const scale = box.width / element.offsetWidth || 1;
      const under = doc.elementFromPoint(
        (event.clientX - box.left) / scale,
        (event.clientY - box.top) / scale,
      );
      const fold = under?.closest("details[data-quoted] > summary");
      if (fold) {
        const quote = fold.parentElement as HTMLDetailsElement;
        quote.open = !quote.open;
        return later();
      }
      const link = under?.closest("a[href]");
      const href = link?.getAttribute("href") ?? "";
      if (!link || href.startsWith("#")) return;
      void latest.current.onLink((link as HTMLAnchorElement).href);
    };
    const loaded = () => {
      // Once its images have arrived too; then once its fonts are ready.
      void element.contentDocument?.fonts?.ready.then(later);
      measure();
    };
    let seen = document.body.clientWidth;
    const turned = () => {
      if (document.body.clientWidth === seen) return;
      seen = document.body.clientWidth;
      later();
    };
    window.addEventListener("resize", turned);
    document.addEventListener("click", press);
    element.addEventListener("load", loaded);
    if (element.contentDocument?.readyState === "complete") loaded();
    return () => {
      window.removeEventListener("resize", turned);
      document.removeEventListener("click", press);
      element.removeEventListener("load", loaded);
      cancelAnimationFrame(frameId);
    };
  }, [shown]);

  return (
    <div
      style={{
        position: "relative",
        overflow: "hidden",
        height: size.height * size.scale || undefined,
      }}
    >
      <iframe
        ref={frame}
        title="Message"
        // Same origin so this page can size it and read what is pressed; no scripts run in it.
        // Presses go to this page, which finds what is under them.
        sandbox="allow-same-origin"
        srcDoc={shown.html}
        scrolling="no"
        style={{
          display: "block",
          border: 0,
          maxWidth: "none",
          background: "transparent",
          pointerEvents: "none",
          height: size.height || 0,
          transformOrigin: "top left",
          transform: size.scale < 1 ? `scale(${size.scale})` : undefined,
          colorScheme: shown.designed ? "light" : look.scheme,
        }}
      />
    </div>
  );
}
