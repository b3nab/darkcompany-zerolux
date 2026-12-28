import { useEffect, useState } from "react";
import { cn } from "cn";

/** How long nothing shows, so that what comes at once does not blink. */
const SOON = 250;
const lengths = ["w-2/3", "w-1/2", "w-3/5", "w-2/5"];

/** Rows on their way: what is there is not known yet, so nothing says it is empty. */
export function Coming({
  rows = 3,
  className,
}: {
  rows?: number;
  className?: string;
}) {
  const [late, setLate] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), SOON);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div role="status" aria-label="Loading" className={cn("grid", className)}>
      {late &&
        Array.from({ length: rows }, (_, i) => (
          <div key={i} className="flex h-13 items-center gap-3 px-2.5">
            <span className="size-7 shrink-0 rounded-[8px] bg-foreground/6" />
            <span className="grid min-w-0 flex-1 gap-2">
              <span
                className={cn(
                  "h-2.5 rounded-full bg-foreground/9",
                  lengths[i % 4],
                )}
              />
              <span
                className={cn(
                  "h-2 rounded-full bg-foreground/5",
                  lengths[(i + 2) % 4],
                )}
              />
            </span>
          </div>
        ))}
    </div>
  );
}
