import { File, Paths } from "expo-file-system";
import { blobBase64, newId } from "@zerolux/chat";
import type { HeldRecordings } from "@zerolux/chat";
import { attachedTo, dropAttached, keepAttached } from "./attached";

const holds = new Map<string, HeldRecordings>();

/**
 * The recordings of a box not in words yet, kept among the app's own files beside what is
 * attached to its draft: the app closed and opened again finds them, and they go.
 */
export function heldRecordings(key: string): HeldRecordings {
  const known = holds.get(key);
  if (known) return known;
  const at = `recordings:${key}`;
  const held: HeldRecordings = {
    all: () =>
      Promise.all(
        attachedTo(at).map(async ({ uri }) => ({
          id: uri,
          audio: await (await fetch(uri)).blob(),
        })),
      ),
    async keep(audio) {
      const file = new File(Paths.cache, `${newId()}.m4a`);
      file.create();
      await file.write(await blobBase64(audio), { encoding: "base64" });
      keepAttached(at, [{ uri: file.uri, name: newId(), type: audio.type }]);
    },
    drop: async (id) => dropAttached(at, [id]),
  };
  holds.set(key, held);
  return held;
}
