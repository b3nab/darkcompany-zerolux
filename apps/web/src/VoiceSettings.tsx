import { useEffect, useState } from "react";
import { Link } from "react-router";
import {
  errorMessage,
  prepared,
  preparing,
  runAction,
  useVoice,
  VOICE,
} from "@zerolux/chat";
import {
  defaultHoldKeys,
  holdKeys,
  holdLabel,
  pressedKeys,
} from "./voice-keys";
import { useHostKeys } from "./desktop-voice";
import { Row, Section, Title } from "@/components/settings";
import { Button } from "@/components/ui/button";

const LANGUAGES = [
  ["en", "English"],
  ["it", "Italiano"],
] as const;

/** The key held to talk: pressed anew while it waits for one, Esc to keep the one there is. */
function HoldKeys() {
  const keys = holdKeys.use();
  // In the desktop, a key another app holds works only in ZeroLux's windows.
  const { failed } = useHostKeys();
  const [waiting, setWaiting] = useState(false);
  useEffect(() => {
    if (!waiting) return;
    const take = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Escape") return setWaiting(false);
      const pressed = pressedKeys(event);
      if (!pressed) return;
      holdKeys.set(pressed);
      setWaiting(false);
    };
    addEventListener("keydown", take, true);
    return () => removeEventListener("keydown", take, true);
  }, [waiting]);
  return (
    <>
      <Row label="Hold to talk">
        <Button
          size="sm"
          variant="outline"
          aria-pressed={waiting}
          onClick={() => setWaiting(!waiting)}
          className="font-mono"
        >
          {waiting ? "Press keys…" : holdLabel(keys)}
        </Button>
        {keys !== defaultHoldKeys() && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => holdKeys.set(defaultHoldKeys())}
          >
            Reset
          </Button>
        )}
      </Row>
      {failed?.keys === keys && (
        <p role="alert" data-keys-failed className="text-sm text-destructive">
          Not available in other apps: {failed.error}
        </p>
      )}
    </>
  );
}

/**
 * The voice the line reads with when an agent has none: the standard voice of each language,
 * as Voice tells it: ready, prepared and how far, or to download, with why its preparation
 * stopped. Prepared on the kernel's computer, by itself too when a person asks to hear it.
 */
export function VoiceLineSettings() {
  const voice = useVoice();
  const [error, setError] = useState("");
  const installed = voice.voices !== undefined;
  async function download(language: string) {
    setError("");
    try {
      await runAction(VOICE, "download_default", { language });
      await voice.reload();
    } catch (e) {
      setError(errorMessage(e));
    }
  }
  return (
    <>
      <Title>Voice line</Title>
      <Section title="Keys">
        <HoldKeys />
      </Section>
      <Section title="Standard voice">
        {installed ? (
          LANGUAGES.map(([language, name]) => {
            const state = voice.defaults?.[language];
            const now = preparing(state);
            const stopped = typeof state === "object" ? state.error : undefined;
            return (
              <div
                key={language}
                data-standard={language}
                data-state={
                  state === true ? "ready" : now ? "preparing" : "download"
                }
                className="flex flex-col gap-1"
              >
                <Row label={name}>
                  {state === true ? (
                    <span className="text-muted-foreground">Ready</span>
                  ) : now ? (
                    <span className="text-muted-foreground">
                      Preparing{" "}
                      <span
                        data-prepared={prepared(now)}
                        className="tabular-nums"
                      >
                        {prepared(now)}%
                      </span>
                    </span>
                  ) : (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void download(language)}
                    >
                      Download
                    </Button>
                  )}
                </Row>
                {stopped && (
                  <p role="alert" className="text-sm text-destructive">
                    {stopped}
                  </p>
                )}
              </div>
            );
          })
        ) : (
          <p className="text-sm text-muted-foreground">
            Add Voice in{" "}
            <Link to="/extensions" className="underline underline-offset-4">
              Extensions
            </Link>{" "}
            to read with the standard voice.
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </Section>
    </>
  );
}
