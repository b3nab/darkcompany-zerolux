import type { PointerEvent, ReactNode } from "react";
import {
  CheckIcon,
  CircleAlertIcon,
  HeadsetIcon,
  LoaderCircleIcon,
  MicIcon,
  PauseIcon,
  PlayIcon,
  PowerIcon,
  SkipForwardIcon,
} from "lucide-react";
import { cn } from "cn";
import type { PillView } from "./desktop-voice";
import { ActorMark } from "@/components/presence";
import { HarnessMark } from "@/components/profile";
import { Button } from "@/components/ui/button";

/** What the line does, in one sign: who speaks, how loud it hears, or what it waits for. */
function Sign({ view, level }: { view: PillView; level: ReactNode }) {
  switch (view.sign) {
    case "hears":
      return level;
    case "works":
      return <LoaderCircleIcon className="animate-spin text-agent" />;
    case "speaks":
      return view.who?.agent ? (
        <ActorMark
          kind="agent"
          name={view.who.agent}
          className="size-full rounded-[inherit] text-[12px]"
        />
      ) : view.who?.harness ? (
        <HarnessMark harness={view.who.harness} className="size-5" />
      ) : (
        <MicIcon />
      );
    case "quiet":
      return <PauseIcon />;
    case "failed":
      return <CircleAlertIcon className="text-destructive" />;
    case "done":
      return <CheckIcon className="text-agent" />;
    default:
      return <MicIcon />;
  }
}

/**
 * The sign the line starts with, which is also where one talks to it: held, it listens, as with
 * its key.
 */
export function TalkSign({
  view,
  level,
  press,
  release,
  className,
}: {
  view: PillView;
  level: ReactNode;
  press: () => void;
  release: () => void;
  className?: string;
}) {
  const hold = (event: PointerEvent<HTMLButtonElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    press();
  };
  return (
    <button
      type="button"
      aria-label="Talk"
      title={`Hold to talk (${view.keys})`}
      data-sign={view.sign}
      onPointerDown={hold}
      onPointerUp={release}
      onPointerCancel={release}
      className={cn(
        "grid shrink-0 touch-none place-items-center bg-foreground/7 text-muted-foreground transition-colors hover:bg-foreground/12 hover:text-foreground active:bg-human/15 [&>svg]:size-4 [&>svg]:stroke-[1.7]",
        view.sign === "speaks" && view.who?.agent && "bg-transparent",
        className,
      )}
    >
      <Sign view={view} level={level} />
    </button>
  );
}

/** Whom it speaks for or to: the agent, or the harness of a session without one, and the session. */
export function Who({ view }: { view: PillView }) {
  if (!view.who)
    return <span className="truncate font-medium">{view.label}</span>;
  const { agent, title } = view.who;
  return (
    <>
      {agent && (
        <span className="max-w-28 shrink-0 truncate font-medium">{agent}</span>
      )}
      <span
        className={cn("min-w-0 truncate", agent ? "text-faint" : "font-medium")}
      >
        {title}
      </span>
    </>
  );
}

/** What is said, or what it does while nothing is. */
export function Words({ view }: { view: PillView }) {
  return (
    <span
      data-text
      data-state={view.label}
      data-preparing={view.preparing}
      className={cn(
        "min-w-0 truncate",
        view.failed
          ? "text-destructive"
          : view.text
            ? "text-muted-foreground"
            : view.live
              ? "text-human-foreground"
              : "text-faint",
      )}
    >
      {view.text ??
        (view.live
          ? "Listening"
          : view.quiet
            ? [view.who && "Quiet", `${view.count} waiting`]
                .filter(Boolean)
                .join(", ")
            : view.sign === "ready"
              ? `Hold ${view.keys} to talk`
              : view.label)}
    </span>
  );
}

/** What can be done with it now: only what does something. */
export function VoiceActs({
  view,
  act,
}: {
  view: PillView;
  act: (what: "skip" | "silence" | "resume" | "handsFree" | "off") => void;
}) {
  return (
    <span className="flex shrink-0 items-center">
      {view.canSkip && (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Skip"
          title="Skip"
          onClick={() => act("skip")}
        >
          <SkipForwardIcon />
        </Button>
      )}
      {view.quiet ? (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Resume"
          title="Resume"
          onClick={() => act("resume")}
        >
          <PlayIcon />
        </Button>
      ) : (
        view.canQuiet && (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Quiet"
            title="Quiet"
            onClick={() => act("silence")}
          >
            <PauseIcon />
          </Button>
        )
      )}
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Hands-free"
        title="Hands-free"
        aria-pressed={view.handsFree}
        onClick={() => act("handsFree")}
        className="text-muted-foreground aria-pressed:bg-human/12 aria-pressed:text-human-foreground"
      >
        <HeadsetIcon />
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Voice off"
        title="Voice off"
        data-voice-off
        onClick={() => act("off")}
      >
        <PowerIcon />
      </Button>
    </span>
  );
}
