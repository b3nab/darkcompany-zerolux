import { useRef, useState } from "react";

/** Mount inside the portal to remember the opener before a child's autoFocus runs. */
export function useModalFocus() {
  const [opener] = useState(() => {
    const active = document.activeElement;
    // Base UI can trace a disappearing menu item back to its own trigger.
    return active instanceof HTMLElement &&
      active !== document.body &&
      !active.closest("[role=menu]")
      ? active
      : null;
  });
  const ref = useRef<HTMLDivElement>(null);
  if (!opener) return {};
  return {
    ref,
    finalFocus: () => {
      // Another control may already have taken over, e.g. after navigating.
      const active = document.activeElement;
      if (active !== document.body && !ref.current?.contains(active))
        return false;
      return opener.isConnected ? opener : null;
    },
  };
}
