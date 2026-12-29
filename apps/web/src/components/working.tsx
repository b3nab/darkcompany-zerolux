import { cn } from "cn";

/** Work going on: a train on its track, still for who wants no motion. */
export function Working({
  className,
  label = "Working",
}: {
  className?: string;
  label?: string;
}) {
  return (
    <span
      role="img"
      aria-label={label}
      className={cn(
        "inline-block h-[3px] w-5 shrink-0 overflow-hidden rounded-full bg-agent/20",
        className,
      )}
    >
      <span className="block h-full w-1/2 animate-[train_1.3s_cubic-bezier(.45,.05,.55,.95)_infinite] rounded-full bg-agent motion-reduce:w-full motion-reduce:animate-none" />
    </span>
  );
}
