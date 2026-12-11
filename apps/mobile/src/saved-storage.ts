import type { DeviceStorage } from "@zerolux/chat";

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
