import { kernelUrl } from "./client";
import { runAction } from "./extensions";
import type { SessionBlock } from "./session-events";
import { VOICE, type Speech } from "./voice";

/** A message's identity stays with it while audio is being prepared and played. */
export interface VoiceReading {
  session: string;
  key: string;
  text: string;
  locale: string;
  actorId?: string;
}

/** Neither the agent's voice nor the standard voice can read it. */
export class NoVoiceAvailable extends Error {
  constructor() {
    super("No voice available.");
  }
}

/** A Console block the person can listen to manually. Tools and reasoning stay on screen. */
export const readableBlock = (block: SessionBlock) =>
  block.kind === "text" || block.kind === "input" ? block.text : undefined;

const baseLanguage = (locale: string) => locale.toLowerCase().split(/[-_]/)[0]!;

// Words that say a text is Italian or English: the languages Voice speaks. Ones both use
// ("in", "no", "a", "i", "come", "so", "do") say nothing.
const WORDS = {
  it: new Set(
    "il lo la gli le un uno una di da con su per tra fra che non è e ed ma o se sono sei siamo del dello della dei degli delle al allo alla ai agli alle dal dalla nel nella nei negli nelle sul sulla questo questa questi queste quello quella anche più ho hai ha abbiamo avete hanno perché quando dove cosa già ora poi ancora molto tutto tutti tutte sì fatto fatta adesso qui così senza dopo prima sempre solo stato stata essere fare va può".split(
      " ",
    ),
  ),
  en: new Set(
    "the an of to on for with and or but is are was were be been being it its this that these those not yes you he she we they have has had does did will would can could should from by at as if what when where which who there here all more now then also just only than into about your our their done".split(
      " ",
    ),
  ),
};

/**
 * The language a text is written in, among those Voice speaks, from the words it uses: the
 * device's own language says nothing of what a session wrote. Undefined when it cannot tell.
 */
export function textLanguage(text: string): "it" | "en" | undefined {
  let it = 0;
  let en = 0;
  // Code and addresses are not the language a text is written in.
  const prose = text
    .replace(/(`{3,}|~{3,})[\s\S]*?(?:\1|$)/g, " ")
    .replace(/`[^`\n]*`/g, " ")
    .replace(/https?:\/\/\S+/gi, " ");
  for (const word of prose.toLowerCase().match(/\p{L}+/gu) ?? []) {
    if (WORDS.it.has(word) || /[àèéìòù]/.test(word)) it++;
    else if (WORDS.en.has(word)) en++;
  }
  if (it === en) return undefined;
  return it > en ? "it" : "en";
}

// The Voice action accepts at most 2,000 characters, including for a single long word.
const MAX_PHRASE = 2000;

/** Prose for a voice to read: code, tables, links and markup said in a few words or left out. */
export function speechSentences(text: string, locale: string): string[] {
  const italian = baseLanguage(locale) === "it";
  const lines: string[] = [];
  let fence: string | undefined;
  let codeLines = 0;
  const code = () =>
    lines.push(
      italian
        ? `Codice, ${codeLines} righe.`
        : `Code block, ${codeLines} lines.`,
    );
  const markdown = text.replace(
    /<(pre|code)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi,
    " ",
  );
  for (const raw of markdown.split(/\r?\n/)) {
    const line = raw.replace(/^(?: {0,3}> ?)+/, "");
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (
        marker &&
        marker[1]![0] === fence[0] &&
        marker[1]!.length >= fence.length &&
        !marker[2]!.trim()
      ) {
        code();
        fence = undefined;
      } else codeLines++;
    } else if (marker) {
      fence = marker[1];
      codeLines = 0;
    } else if (!/^(?: {4}|\t| {0,3}\[[^\]]+\]:)/.test(line)) lines.push(line);
  }
  if (fence) code();
  const prose = lines
    .join("\n")
    .replace(
      /^(?=[^\n]*\|)[^\n]+\n[\t ]*\|?[ \t]*:?-+:?(?:[ \t]*\|[ \t]*:?-+:?)*[ \t]*\|?[ \t]*(?:\n(?=[^\n]*\|)[^\n]+)*/gm,
      (table) => {
        const rows = table.split("\n").length - 2;
        return italian
          ? `Tabella con ${rows} righe.`
          : `Table with ${rows} rows.`;
      },
    )
    .replace(/(`+)[\s\S]*?\1(?!`)/g, " ")
    .replace(/!?\[([^\]]*)\]\((?:[^()\n]|\([^()\n]*\))*\)/g, "$1")
    .replace(/!?\[([^\]]+)\]\[[^\]]*\]/g, "$1")
    .replace(/<?https?:\/\/[^\s>]+>?/gi, " ")
    .replace(/<\/?[a-z][^>]*>/gi, " ")
    .replace(/^[\t ]*(?:#{1,6}|[-+*]|\d+\.)[\t ]+/gm, "")
    .replace(/[*_~|`]+/g, " ");
  const phrases: string[] = [];
  for (const sentence of prose.split(/(?<=[.!?…])\s+|\n+/u)) {
    let rest = sentence.replace(/\s+/gu, " ").trim();
    if (!/[\p{L}\p{N}\p{S}]/u.test(rest)) continue;
    while (rest.length > MAX_PHRASE) {
      const space = rest.lastIndexOf(" ", MAX_PHRASE);
      let cut = space > 0 ? space : MAX_PHRASE;
      if (/[\uD800-\uDBFF]/.test(rest[cut - 1]!)) cut--;
      phrases.push(rest.slice(0, cut));
      rest = rest.slice(cut).trimStart();
    }
    if (rest) phrases.push(rest);
  }
  return phrases;
}

export interface VoiceReader {
  /** True when heard in full, false if empty or stopped. A playback failure rejects. */
  read(item: VoiceReading): Promise<boolean>;
  stop(): void;
  getSnapshot(): VoiceReading | undefined;
  subscribe(listener: () => void): () => void;
}

interface ReaderOptions {
  /** The client's WAV player. Stop and release the audio on abort. */
  play?(piece: Speech, signal: AbortSignal): Promise<void>;
  /** Latest useVoice result, read at the beginning of each message. */
  capabilities?(): {
    voices?: readonly { actor_id: string }[];
    defaults?: Record<string, boolean>;
  };
  kernel?: string;
}

/** Create once per client and share the same reader with the queue and manual Listen. */
export function createVoiceReader({
  play,
  capabilities,
  kernel,
}: ReaderOptions): VoiceReader {
  const listeners = new Set<() => void>();
  const changed = () => listeners.forEach((fn) => fn());
  let active:
    | { item: VoiceReading; stop(): void; done: Promise<boolean> }
    | undefined;

  async function perform(item: VoiceReading, signal: AbortSignal) {
    // Read in the language it is written in; the device's says only what to fall back to.
    const written = textLanguage(item.text);
    const language = written ?? baseLanguage(item.locale);
    const phrases = speechSentences(item.text, language);
    if (!phrases.length || signal.aborted) return false;
    const { voices, defaults } = capabilities?.() ?? {};
    const tiers: ("speak" | "speak_default")[] = [];
    if (item.actorId && voices?.some((v) => v.actor_id === item.actorId))
      tiers.push("speak");
    if (defaults?.[language]) tiers.push("speak_default");
    if (!play || !tiers.length) throw new NoVoiceAvailable();

    let at = 0;
    let failed: unknown;
    for (const action of tiers) {
      if (signal.aborted) break;
      const tier = new AbortController();
      const cancel = () => tier.abort();
      signal.addEventListener("abort", cancel, { once: true });
      const prepare = (index: number) => {
        const call = runAction(
          VOICE,
          action,
          {
            text: phrases[index],
            ...(action === "speak" ? { actor_id: item.actorId } : {}),
            // The agent's voice is told the language only when the text says it.
            ...(action === "speak_default" || written ? { language } : {}),
          },
          kernel ?? kernelUrl(),
          tier.signal,
        ) as Promise<Speech>;
        // Prefetch may reject before the current audio finishes.
        call.catch(() => {});
        return call;
      };
      try {
        let next = prepare(at);
        for (; at < phrases.length; at++) {
          const piece = await next;
          if (signal.aborted) return false;
          if (at + 1 < phrases.length) next = prepare(at + 1);
          await play(piece, tier.signal);
          if (signal.aborted) return false;
        }
        return true;
      } catch (error) {
        // The next voice starts with the first phrase that did not finish playing.
        failed = error;
      } finally {
        cancel();
        signal.removeEventListener("abort", cancel);
      }
    }
    if (signal.aborted) return false;
    throw failed;
  }

  return {
    read(item) {
      if (active?.item.session === item.session && active.item.key === item.key)
        return active.done;
      active?.stop();
      const controller = new AbortController();
      const stopped = new Promise<false>((resolve) =>
        controller.signal.addEventListener("abort", () => resolve(false), {
          once: true,
        }),
      );
      const done = Promise.race([
        stopped,
        Promise.resolve().then(() => perform(item, controller.signal)),
      ]).finally(() => {
        if (active?.done === done) {
          active = undefined;
          changed();
        }
      });
      active = { item, stop: () => controller.abort(), done };
      changed();
      return done;
    },
    stop() {
      if (!active) return;
      active.stop();
      active = undefined;
      changed();
    },
    getSnapshot: () => active?.item,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
