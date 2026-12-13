import { Link } from "react-router";
import { SquareIcon, Volume2Icon } from "lucide-react";
import { errorMessage, NoVoiceAvailable, prepared } from "@zerolux/chat";
import type { VoicePreparation } from "@zerolux/chat";
import { cn } from "cn";
import { ON_POINT } from "@/components/session-blocks";
import { Button } from "@/components/ui/button";

/** Where the voices the line reads with are set up. */
export const VOICE_SETTINGS = "/settings/voice-line";

/**
 * Hears a text in its agent's voice or the standard voice, or stops it; how far
 * the standard voice is prepared first, or what went wrong, shows beside it,
 * with the way to a voice when there is none. Among its message's actions, in
 * sight when the message is pointed at, and while it reads.
 */
export function Listen({
  reading,
  preparing,
  error,
  toggle,
}: {
  reading: boolean;
  preparing?: VoicePreparation;
  error?: unknown;
  toggle: () => void;
}) {
  return (
    <>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label={reading ? "Stop reading" : "Listen"}
        title={reading ? "Stop reading" : "Listen"}
        aria-pressed={reading}
        onClick={toggle}
        className={cn(
          "text-faint hover:text-foreground aria-pressed:text-agent-foreground aria-pressed:opacity-100",
          ON_POINT,
        )}
      >
        {reading ? <SquareIcon /> : <Volume2Icon />}
      </Button>
      {preparing && (
        <p
          data-preparing={prepared(preparing)}
          className="text-xs text-muted-foreground"
        >
          Preparing voice{" "}
          <span className="tabular-nums">{prepared(preparing)}%</span>
        </p>
      )}
      {!preparing && error !== undefined && (
        <p role="alert" className="text-xs text-destructive">
          {error instanceof NoVoiceAvailable ? (
            <>
              No voice can read this: set one up in{" "}
              <Link
                to={VOICE_SETTINGS}
                className="underline underline-offset-4"
              >
                Voice line settings
              </Link>
              .
            </>
          ) : (
            errorMessage(error)
          )}
        </p>
      )}
    </>
  );
}
