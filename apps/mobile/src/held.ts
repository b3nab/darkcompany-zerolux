import { File, Paths } from "expo-file-system";
import { blobBase64, newId } from "@zerolux/chat";
import type { HeldRecordings, VoiceUse } from "@zerolux/chat";
import { attachedTo, dropAttached, keepAttached } from "./attached";

const holds = new Map<string, HeldRecordings>();

/**
 * The recordings of a box not in words yet, kept among the app's own files beside what is
 * attached to its draft, each named by what it was recorded for: the app closed and opened
 * again finds them, and they go.
 */
export function heldRecordings(key: string): HeldRecordings {
  const known = holds.get(key);
  if (known) return known;
  const at = `recordings:${key}`;
  const held: HeldRecordings = {
    all: () =>
      Promise.all(
        attachedTo(at).map(async ({ uri, name }) => ({
          id: uri,
          audio: await (await fetch(uri)).blob(),
          use: (name.startsWith("message ")
            ? "message"
            : "dictation") satisfies VoiceUse,
        })),
      ),
    async keep(audio, use) {
      const file = new File(Paths.cache, `${newId()}.m4a`);
      file.create();
      await file.write(await blobBase64(audio), { encoding: "base64" });
      keepAttached(at, [
        { uri: file.uri, name: `${use} ${newId()}`, type: audio.type },
      ]);
    },
    drop: async (id) => dropAttached(at, [id]),
  };
  holds.set(key, held);
  return held;
}
