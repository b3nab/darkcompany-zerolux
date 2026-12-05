import type { ReactElement } from "react";
import { colorOf, initialsOf, keyLabel, macKeyboard } from "@zerolux/ui/host";
import type { BadgeTone, Tone } from "@zerolux/ui";
import { cn } from "cn";
import { Kbd } from "@/components/ui/kbd";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

/** Each tone's ink, for text and icons. */
export const tones: Record<Tone, string> = {
  default: "",
  muted: "text-muted-foreground",
  success: "text-success",
  warning: "text-attention",
  danger: "text-destructive",
  agent: "text-agent-foreground",
  human: "text-human-foreground",
  attention: "text-attention",
};

/** Each badge tone's dot. */
export const dots: Record<BadgeTone, string> = {
  default: "bg-faint",
  muted: "bg-faint",
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-destructive",
  agent: "bg-agent",
  human: "bg-human",
  attention: "bg-attention",
  accent: "bg-foreground/60",
};

/** The authors' six colors, each as a dot, a tint with its ink, and a ring. */
export const palette = [
  {
    dot: "bg-author-0",
    tint: "bg-author-0/15 text-author-0",
    ring: "ring-author-0/30",
  },
  {
    dot: "bg-author-1",
    tint: "bg-author-1/15 text-author-1",
    ring: "ring-author-1/30",
  },
  {
    dot: "bg-author-2",
    tint: "bg-author-2/15 text-author-2",
    ring: "ring-author-2/30",
  },
  {
    dot: "bg-author-3",
    tint: "bg-author-3/15 text-author-3",
    ring: "ring-author-3/30",
  },
  {
    dot: "bg-author-4",
    tint: "bg-author-4/15 text-author-4",
    ring: "ring-author-4/30",
  },
  {
    dot: "bg-author-5",
    tint: "bg-author-5/15 text-author-5",
    ring: "ring-author-5/30",
  },
] as const;

/** Someone outside the workspace: their initials on the color their address keeps. */
export function PersonMark({
  name,
  email,
  className,
}: {
  name: string;
  email?: string;
  className?: string;
}) {
  const color = palette[colorOf(email || name)]!;
  return (
    <span
      aria-hidden
      title={email ? `${name} <${email}>` : name}
      className={cn(
        "inline-flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold ring-1 ring-inset select-none",
        color.tint,
        color.ring,
        className,
      )}
    >
      {initialsOf(name, email)}
    </span>
  );
}

const mac = macKeyboard();

/** Keys as the system writes them, in a cap; only where there is a keyboard. */
export function KeyCap({
  keys,
  className,
}: {
  keys: string;
  className?: string;
}) {
  return (
    <Kbd
      className={cn(
        "h-[18px] min-w-[18px] rounded-[4px] border border-border/70 bg-muted/60 px-1 font-mono text-[10.5px] font-normal text-muted-foreground pointer-coarse:hidden",
        className,
      )}
    >
      {keyLabel(keys, mac)}
    </Kbd>
  );
}

/**
 * What a button does, in a tooltip on a computer, with its keys: what it holds is the
 * button, which keeps its own label for those who hear the screen.
 */
export function Tip({
  label,
  shortcut,
  children,
}: {
  label: string;
  shortcut?: string;
  children: ReactElement<Record<string, unknown>>;
}) {
  return (
    <Tooltip>
      <TooltipTrigger delay={400} closeDelay={0} render={children} />
      <TooltipContent side="bottom" className="px-2 py-1 pointer-coarse:hidden">
        {label}
        {shortcut && (
          <KeyCap
            keys={shortcut}
            className="border-background/25 bg-background/15 text-background"
          />
        )}
      </TooltipContent>
    </Tooltip>
  );
}
