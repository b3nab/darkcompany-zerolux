import { address, isTabs, pageOf } from "./tabs";
import type { Tabs } from "./tabs";

/** What a window keeps to be found again: its tabs and the section whose list it holds. */
export interface WindowState {
  tabs: Tabs;
  pinned: string;
}

interface Saved extends WindowState {
  at: number;
}

const DAY = 86_400_000;
const WINDOW = "zerolux-window";

const isSaved = (value: unknown): value is Saved => {
  const saved = value as Saved | null;
  return (
    !!saved &&
    isTabs(saved.tabs) &&
    typeof saved.pinned === "string" &&
    typeof saved.at === "number"
  );
};

// Held for the window's whole life: no other window takes the same state.
const hold = (name: string) =>
  new Promise<boolean>((resolve) => {
    if (!globalThis.navigator?.locks) return resolve(true);
    void navigator.locks.request(name, { ifAvailable: true }, (lock) => {
      resolve(!!lock);
      return lock ? new Promise(() => {}) : undefined;
    });
  });

/**
 * A window's own state in this browser, among those of every window of the workspace. A
 * window reloaded finds its own again; one reopened, as the desktop reopens its windows after
 * a restart, takes the latest that no open window holds and that was left on the page it
 * opens at; opened at no tab's page, as in the settings, the latest left. Without storage a
 * window starts empty and keeps nothing.
 */
export async function claimWindow(
  workspace: string,
  path?: string,
): Promise<{
  /** What the window last kept. */
  read: () => WindowState | undefined;
  keep: (state: WindowState) => void;
}> {
  const prefix = `zerolux-tabs:${workspace}:`;
  try {
    const saved = new Map<string, Saved>();
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(prefix)) continue;
      const one: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
      // What no window came back for in a month goes.
      if (isSaved(one) && Date.now() - one.at < 30 * DAY)
        saved.set(key.slice(prefix.length), one);
      else localStorage.removeItem(key);
    }
    const own = sessionStorage.getItem(WINDOW);
    const left = [...saved]
      .filter(
        ([id, one]) =>
          id !== own &&
          (path === undefined ||
            pageOf(address(one.tabs) ?? "") === pageOf(path)),
      )
      .sort(([, a], [, b]) => b.at - a.at)
      .map(([id]) => id);
    let id: string | undefined;
    for (const candidate of [...(own ? [own] : []), ...left])
      if (await hold(prefix + candidate)) {
        id = candidate;
        break;
      }
    if (!id) {
      id = crypto.randomUUID();
      await hold(prefix + id);
    }
    sessionStorage.setItem(WINDOW, id);
    const key = prefix + id;
    return {
      read: () => {
        try {
          const one: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
          return isSaved(one) ? one : undefined;
        } catch {
          return undefined;
        }
      },
      keep: (state) => {
        try {
          localStorage.setItem(
            key,
            JSON.stringify({ ...state, at: Date.now() } satisfies Saved),
          );
        } catch {
          // Kept until the window closes.
        }
      },
    };
  } catch {
    return { read: () => undefined, keep: () => {} };
  }
}
