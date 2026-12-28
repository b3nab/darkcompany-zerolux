import { authorColor } from "@zerolux/chat";
import { cn } from "cn";
import type { Tone } from "@zerolux/chat";
import { Lamp } from "./lamp";

export type { Tone };

const text: Record<Tone, string> = {
  working: "text-agent-foreground",
  asks: "text-attention",
  failed: "text-destructive",
  idle: "text-foreground",
  off: "text-muted-foreground",
};

export function Presence({
  tone,
  children,
  className,
}: {
  tone: Tone;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span
      data-tone={tone}
      className={cn(
        "inline-flex items-center gap-1.5 text-xs",
        text[tone],
        className,
      )}
    >
      <Lamp kind="agent" state={tone} className="size-1.5" />
      {children}
    </span>
  );
}

/** A person is round, an agent is square: the shape says who acted, not only the name. */
export function ActorMark({
  kind,
  name,
  className,
}: {
  kind: "human" | "agent";
  name: string;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "relative isolate inline-flex size-8 shrink-0 items-center justify-center overflow-hidden text-xs leading-none font-semibold before:absolute before:inset-0 before:-z-10 before:bg-current before:opacity-14",
        authorColor(name),
        kind === "human" ? "rounded-full" : "rounded-[30%]",
        className,
      )}
    >
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}

/** The small uppercase label above a section or page. */
export function Eyebrow({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "font-mono text-[11px] font-medium tracking-[0.09em] text-faint uppercase",
        className,
      )}
    >
      {children}
    </span>
  );
}
