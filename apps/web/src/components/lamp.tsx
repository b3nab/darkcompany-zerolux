import { cn } from "cn";
import type { MemberTone } from "@zerolux/chat";

export type LampState = MemberTone;

const look: Record<LampState, string> = {
  on: "bg-human",
  working: "bg-agent",
  asks: "bg-attention",
  failed: "bg-destructive",
  idle: "bg-agent/60",
  off: "ring-1 ring-faint ring-inset",
};

/** The small light beside a member: round for people, square for agents, like their marks. */
export function Lamp({
  kind,
  state,
  className,
}: {
  kind: "human" | "agent";
  state: LampState;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-block size-2 shrink-0",
        kind === "human" ? "rounded-full" : "rounded-[1.5px]",
        look[state],
        className,
      )}
    />
  );
}
