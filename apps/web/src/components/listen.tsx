import { Link } from "react-router";
import { SquareIcon, Volume2Icon } from "lucide-react";
import { errorMessage, NoVoiceAvailable } from "@zerolux/chat";
import { Button } from "@/components/ui/button";

/** Where the voices the line reads with are set up. */
export const VOICE_SETTINGS = "/settings/voice-line";

/**
 * Hears a text in its agent's voice, the standard voice or this device's, or stops it; what
 * went wrong shows under it, with the way to a voice when there is none.
 */
export function Listen({
  reading,
  error,
  toggle,
}: {
  reading: boolean;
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
        className="text-faint hover:text-foreground aria-pressed:text-agent-foreground"
      >
        {reading ? <SquareIcon /> : <Volume2Icon />}
      </Button>
      {error !== undefined && (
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
