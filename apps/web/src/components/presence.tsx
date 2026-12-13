import { cn } from "cn";
import type { Tone } from "@zerolux/chat";
import { CharacterFace, useFace } from "./character";
import { Lamp } from "./lamp";

export type { Tone };

const text: Record<Tone, string> = {
  working: "text-agent-foreground",
  connecting: "text-muted-foreground",
  connected: "text-foreground",
  attention: "text-attention",
  stopped: "text-muted-foreground",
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

/**
 * A person is round, an agent is square: the shape says who acted, not only the name. An agent
 * with a character shows its face in its square, else its initials.
 */
export function ActorMark({
  kind,
  name,
  id,
  className,
}: {
  kind: "human" | "agent";
  name: string;
  /** Whose mark it is: an agent's character shows by it. */
  id?: string;
  className?: string;
}) {
  const face = useFace(kind === "agent" ? id : undefined);
  return (
    <span
      aria-hidden
      className={cn(
        "inline-flex size-8 shrink-0 items-center justify-center overflow-hidden border text-xs font-semibold",
        kind === "human"
          ? "rounded-full border-human/35 bg-human/10 text-human-foreground"
          : "rounded-[22%] border-agent/35 bg-agent/10 font-mono font-normal text-agent-foreground",
        className,
      )}
    >
      {face ? (
        <CharacterFace preview={face} className="size-full" />
      ) : kind === "human" ? (
        name.slice(0, 1).toUpperCase()
      ) : (
        name.slice(0, 2)
      )}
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
