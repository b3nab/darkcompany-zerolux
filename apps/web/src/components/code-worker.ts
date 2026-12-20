import type {
  CodeHighlighterPlugin,
  HighlightOptions,
  ThemeInput,
} from "streamdown";

type Result = NonNullable<ReturnType<CodeHighlighterPlugin["highlight"]>>;

/** What the worker answers: the block's colours under the number it was asked with. */
type Answered = { data: { id?: number; result?: Result } };
/**
 * What of a worker this needs: the real one that holds every grammar, or a test's. Its
 * handlers are this module's to set; whatever kind of event the place gives them.
 */
export interface HighlightPlace {
  postMessage(message: { id: number; options: HighlightOptions }): void;
  onmessage: ((event: never) => unknown) | null;
  onerror?: ((event: never) => unknown) | null;
  onmessageerror?: ((event: never) => unknown) | null;
}

/** The themes code is coloured for: one a light page, one a dark. */
const THEMES: [ThemeInput, ThemeInput] = ["github-light", "github-dark"];
/** How much coloured code is kept, to show a block again at once: characters of code. */
const KEPT = 2_000_000;

const named = (theme: ThemeInput) =>
  typeof theme === "string" ? theme : (theme.name ?? "custom");

/**
 * Code coloured off the page's thread, by the worker in `place`: the page goes on scrolling
 * and drawing while a long block is read, and the block takes its colours once they are in.
 * One block at a time is asked. A block shown twice is asked for once; one coloured before
 * is there at once; of a block that streams, only as far as it has come is asked. `failed`
 * is told once if the worker fails: what it coloured is still shown, nothing more comes.
 */
export function highlighterIn(
  place: HighlightPlace,
  failed?: () => void,
  /** How long an answer is waited for before the next block is asked, in ms. */
  patience = 15_000,
): CodeHighlighterPlugin {
  let seq = 0;
  let flying:
    | {
        id: number;
        key: string;
        keep: number;
        lost: ReturnType<typeof setTimeout>;
      }
    | undefined;
  const queue: { key: string; options: HighlightOptions }[] = [];
  const told = new Map<string, ((result: Result) => void)[]>();
  const kept = new Map<string, { result: Result; size: number }>();
  let size = 0;
  const keyOf = (options: HighlightOptions) =>
    `${options.language}\n${options.themes.map(named).join()}\n${options.isIncomplete ? 1 : 0}\n${options.code}`;
  const next = () => {
    if (flying) return;
    const ask = queue.shift();
    if (!ask) return;
    const id = ++seq;
    flying = {
      id,
      key: ask.key,
      // A block still streaming is superseded by its next update: not kept.
      keep: ask.options.isIncomplete ? 0 : ask.options.code.length + 1,
      // An answer that never comes does not hold up the blocks after it.
      lost: setTimeout(() => {
        if (flying?.id !== id) return;
        told.delete(flying.key);
        flying = undefined;
        next();
      }, patience),
    };
    place.postMessage({ id, options: ask.options });
  };
  place.onmessage = ({ data }: Answered) => {
    if (!flying || data?.id !== flying.id) return;
    const { key, keep, lost } = flying;
    clearTimeout(lost);
    flying = undefined;
    const waiting = told.get(key) ?? [];
    told.delete(key);
    const result = data.result;
    if (result) {
      if (keep) {
        kept.set(key, { result, size: keep });
        size += keep;
        // The oldest go first.
        for (const [old, { size: freed }] of kept) {
          if (size <= KEPT || kept.size === 1) break;
          kept.delete(old);
          size -= freed;
        }
      }
      for (const tell of waiting) tell(result);
    }
    next();
  };
  let broken = false;
  const fail = () => {
    if (broken) return;
    broken = true;
    failed?.();
  };
  place.onerror = fail;
  place.onmessageerror = fail;
  return {
    name: "shiki",
    type: "code-highlighter",
    getThemes: () => THEMES,
    // The worker colours what it knows, and leaves the rest as it is written.
    getSupportedLanguages: () => [],
    supportsLanguage: () => true,
    highlight(options, tell) {
      const key = keyOf(options);
      const done = kept.get(key);
      if (done) {
        // Shown again: among the last to go.
        kept.delete(key);
        kept.set(key, done);
        return done.result;
      }
      if (tell) told.set(key, [...(told.get(key) ?? []), tell]);
      if (flying?.key === key || queue.some((ask) => ask.key === key))
        return null;
      if (options.isIncomplete) {
        // What its block outgrew while it waited is not asked.
        const outgrown = queue.findIndex(
          (ask) =>
            ask.options.isIncomplete &&
            ask.options.language === options.language &&
            options.code.startsWith(ask.options.code),
        );
        if (outgrown >= 0) told.delete(queue.splice(outgrown, 1)[0]!.key);
      }
      queue.push({ key, options });
      next();
      return null;
    },
  };
}
