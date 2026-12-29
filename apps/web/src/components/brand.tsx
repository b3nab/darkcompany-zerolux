import { cn } from "cn";
import { mark, stroke } from "@zerolux/theme/logo";

/** The mark alone. */
export function Mark({ className }: { className?: string }) {
  return (
    <svg
      viewBox={mark.viewBox}
      role="img"
      aria-label="ZeroLux"
      className={cn("size-5", className)}
    >
      <path
        d={mark.ring}
        fill="none"
        strokeWidth={stroke}
        className="stroke-logo-ink"
      />
      <circle {...mark.dot} className="fill-logo-dot" />
    </svg>
  );
}
