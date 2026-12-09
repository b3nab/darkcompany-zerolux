import { useEffect, useState } from "react";
import { Link } from "react-router";
import { errorMessage, runAction, useVoice, VOICE } from "@zerolux/chat";
import { Row, Section, Title } from "@/components/settings";
import { Button } from "@/components/ui/button";

const LANGUAGES = [
  ["en", "English"],
  ["it", "Italiano"],
] as const;

/** The voices this browser reads with by itself, as it finds them. */
function useDeviceVoices() {
  const synth = globalThis.speechSynthesis;
  const count = () =>
    synth?.getVoices().filter((voice) => voice.localService).length ?? 0;
  const [voices, setVoices] = useState(count);
  useEffect(() => {
    if (!synth) return;
    const changed = () => setVoices(count());
    synth.addEventListener("voiceschanged", changed);
    return () => synth.removeEventListener("voiceschanged", changed);
    // The browser's own speech does not change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return voices;
}

/**
 * The voices the line reads with when an agent has none: the standard voice, made on the
 * kernel's computer for each language once downloaded, then this device's own.
 */
export function VoiceLineSettings() {
  const voice = useVoice();
  const device = useDeviceVoices();
  // The languages asked to download, until the kernel says they are ready.
  const [asked, setAsked] = useState<string[]>([]);
  const [error, setError] = useState("");
  const installed = voice.voices !== undefined;
  async function download(language: string) {
    setError("");
    setAsked((was) => [...was, language]);
    try {
      await runAction(VOICE, "download_default", { language });
    } catch (e) {
      setAsked((was) => was.filter((one) => one !== language));
      setError(errorMessage(e));
    }
  }
  return (
    <>
      <Title>Voice line</Title>
      <Section title="Standard voice">
        {installed ? (
          LANGUAGES.map(([language, name]) => (
            <Row key={language} label={name}>
              {voice.defaults?.[language] ? (
                <span className="text-muted-foreground">Ready</span>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={asked.includes(language)}
                  onClick={() => void download(language)}
                >
                  {asked.includes(language) ? "Downloading…" : "Download"}
                </Button>
              )}
            </Row>
          ))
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
      <Section title="This device">
        <Row label="Voices">
          <span className="text-muted-foreground">{device || "None"}</span>
        </Row>
      </Section>
    </>
  );
}
