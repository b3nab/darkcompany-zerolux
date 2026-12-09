import type * as Speech from "expo-speech";
import type { DeviceSpeech, DeviceStorage } from "@zerolux/chat";

type SpeechModule = Pick<
  typeof Speech,
  "speak" | "stop" | "getAvailableVoicesAsync"
>;

/**
 * The phone's own voices, for the voice line when an agent has none and the standard voice
 * is not there: one phrase at a time, ended when it is heard or stopped. They speak in the
 * app's own sound, so `aloud` makes the phone play before each phrase: without it, a phone
 * with its switch on silent says nothing.
 */
export function phoneSpeech(
  speech: SpeechModule,
  later = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms)),
  aloud: () => Promise<unknown> = async () => {},
): DeviceSpeech {
  let ended: (() => void) | undefined;
  return {
    async voices() {
      // Android lists its voices once its engine is up: asked again a moment later.
      let found = await speech.getAvailableVoicesAsync();
      if (!found.length) {
        await later(500);
        found = await speech.getAvailableVoicesAsync();
      }
      return found.map((voice) => ({ language: voice.language }));
    },
    speak: (text, language) =>
      new Promise<void>((resolve, reject) => {
        const end = () => {
          if (ended === end) ended = undefined;
          resolve();
        };
        ended = end;
        const say = () => {
          // Stopped meanwhile: it has ended, and nothing is said.
          if (ended !== end) return;
          speech.speak(text, {
            language,
            onDone: end,
            onStopped: end,
            onError: (error) => {
              if (ended === end) ended = undefined;
              reject(error);
            },
          });
        };
        // A phone that cannot be made to play aloud still speaks, as loud as it is set.
        void aloud().then(say, say);
      }),
    cancel() {
      const end = ended;
      ended = undefined;
      void speech.stop();
      end?.();
    },
  };
}

/**
 * Read aloud choices kept in one of the phone's saved files: read once, then from memory, and
 * written whole on each change.
 */
export function savedStorage(
  read: () => Promise<unknown>,
  write: (all: Record<string, string>) => void,
): DeviceStorage {
  let all: Promise<Record<string, string>> | undefined;
  const kept = () =>
    (all ??= read().then((saved) =>
      saved && typeof saved === "object"
        ? { ...(saved as Record<string, string>) }
        : {},
    ));
  return {
    getItem: async (key) => (await kept())[key] ?? null,
    async setItem(key, value) {
      const now = await kept();
      now[key] = value;
      write(now);
    },
  };
}
