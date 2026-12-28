import { cn } from "cn";

/** Work going on: three lights passing it along, still for who wants no motion. */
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
      className={cn("inline-flex items-center gap-0.75", className)}
    >
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          style={{ animationDelay: `${i * 160}ms` }}
          className="size-1 animate-[working_1.1s_ease-in-out_infinite] rounded-full bg-agent motion-reduce:animate-none"
        />
      ))}
    </span>
  );
}
