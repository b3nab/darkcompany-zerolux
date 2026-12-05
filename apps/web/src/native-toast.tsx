import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { CircleAlertIcon, CircleCheckIcon, XIcon } from "lucide-react";
import type { Toast } from "@zerolux/ui";
import { listenToasts } from "@zerolux/ui/host";
import { Button } from "@/components/ui/button";

/** How long a toast stays: long enough to undo what it says, when it offers to. */
export const toastTime = (toast: Toast) => (toast.action ? 10_000 : 4_000);

/**
 * What views say just happened, at the bottom of the window, the newest last; each goes by
 * itself, at once when its action is pressed.
 */
export function Toaster() {
  const [shown, setShown] = useState<(Toast & { id: number })[]>([]);
  useEffect(() => {
    let next = 0;
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const stop = listenToasts((toast) => {
      const id = ++next;
      setShown((all) => [...all, { ...toast, id }]);
      const timer = setTimeout(() => {
        timers.delete(timer);
        setShown((all) => all.filter((one) => one.id !== id));
      }, toastTime(toast));
      timers.add(timer);
    });
    return () => {
      stop();
      for (const timer of timers) clearTimeout(timer);
    };
  }, []);
  // Over the page once it is there; a page drawn on a server has none.
  const [page, setPage] = useState<HTMLElement>();
  useEffect(() => setPage(document.body), []);
  const close = (id: number) =>
    setShown((all) => all.filter((one) => one.id !== id));
  if (!page) return null;
  return createPortal(
    <ol
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-5 z-100 flex flex-col items-center gap-2 px-4"
    >
      {shown.map((toast) => (
        <li
          key={toast.id}
          role="status"
          className="pointer-events-auto flex w-full max-w-sm items-center gap-3 rounded-lg bg-popover py-2 pr-1.5 pl-3.5 text-popover-foreground shadow-lg ring-1 ring-foreground/10 animate-in fade-in-0 slide-in-from-bottom-2"
        >
          {toast.tone === "success" && (
            <CircleCheckIcon
              aria-hidden
              className="size-4 shrink-0 text-success"
            />
          )}
          {toast.tone === "danger" && (
            <CircleAlertIcon
              aria-hidden
              className="size-4 shrink-0 text-destructive"
            />
          )}
          <div className="flex min-w-0 flex-1 flex-col py-0.5">
            <p className="truncate text-[13px] font-medium">{toast.title}</p>
            {toast.description && (
              <p className="truncate text-xs text-muted-foreground">
                {toast.description}
              </p>
            )}
          </div>
          {toast.action && (
            <Button
              size="sm"
              variant="ghost"
              className="shrink-0 font-semibold"
              onClick={() => {
                close(toast.id);
                toast.action?.onPress();
              }}
            >
              {toast.action.title}
            </Button>
          )}
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label="Close"
            className="shrink-0 text-faint"
            onClick={() => close(toast.id)}
          >
            <XIcon />
          </Button>
        </li>
      ))}
    </ol>,
    page,
  );
}
