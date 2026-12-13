import { kernelUrl } from "./client";
import { runAction } from "./extensions";
import type { SessionBlock } from "./session-events";
import { sharedLatest, sharedRead } from "./shared-read";
import { readVoices, VOICE } from "./voice";
import type { Speech, StandardVoice, VoicePreparation } from "./voice";

/** A message's identity stays with it while audio is being prepared and played. */
export interface VoiceReading {
  session: string;
  key: string;
  text: string;
  locale: string;
  actorId?: string;
}

/** What reads now: while the voice it waits for is being prepared, how far that is. */
export type VoiceReadingNow = VoiceReading & { preparing?: VoicePreparation };

/** Neither the agent's voice nor a standard voice of its language exists. */
export class NoVoiceAvailable extends Error {
  constructor() {
    super("No voice available.");
  }
}

/** The standard voice a reading waited for could not be prepared: why, as Voice says it. */
export class VoicePreparationFailed extends Error {}

/** Settles after `ms`, or as soon as `signal` aborts. */
const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
  });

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
  getSnapshot(): VoiceReadingNow | undefined;
  subscribe(listener: () => void): () => void;
}

interface ReaderOptions {
  /** The client's WAV player. Stop and release the audio on abort. */
  play?(piece: Speech, signal: AbortSignal): Promise<void>;
  /** Latest useVoice result, read at the beginning of each message. */
  capabilities?(): {
    voices?: readonly { actor_id: string }[];
    defaults?: Record<string, StandardVoice>;
  };
  kernel?: string;
  /** How long a reading waits between looks at the voice being prepared for it, in ms. */
  every?: number;
}

/** Create once per client and share the same reader with the queue and manual Listen. */
export function createVoiceReader({
  play,
  capabilities,
  kernel,
  every = 1000,
}: ReaderOptions): VoiceReader {
  const listeners = new Set<() => void>();
  const changed = () => listeners.forEach((fn) => fn());
  let active:
    | {
        item: VoiceReading;
        now: VoiceReadingNow;
        stop(): void;
        done: Promise<boolean>;
      }
    | undefined;

  async function perform(
    item: VoiceReading,
    signal: AbortSignal,
    mark: (preparing?: VoicePreparation) => void,
  ) {
    // Read in the language it is written in; the device's says only what to fall back to.
    const written = textLanguage(item.text);
    const language = written ?? baseLanguage(item.locale);
    const phrases = speechSentences(item.text, language);
    if (!phrases.length || signal.aborted) return false;
    const { voices, defaults } = capabilities?.() ?? {};
    const tiers: ("speak" | "speak_default")[] = [];
    if (item.actorId && voices?.some((v) => v.actor_id === item.actorId))
      tiers.push("speak");
    // A standard voice not ready yet reads too: Voice prepares it first.
    if (defaults?.[language] !== undefined) tiers.push("speak_default");
    if (!play || !tiers.length) throw new NoVoiceAvailable();
    const server = kernel ?? kernelUrl();
    // A phrase plays: the reading is heard, whatever the next one waits for.
    let playing = false;

    /**
     * Waits while the language's standard voice is prepared, the reading showing how far:
     * until it is ready, or gone and to be asked for again. Why it stopped is thrown.
     */
    async function ready(state: StandardVoice | undefined, stop: AbortSignal) {
      const stopped = new Promise<void>((resolve) =>
        stop.addEventListener("abort", () => resolve(), { once: true }),
      );
      for (;;) {
        if (typeof state === "object") {
          if (state.error) throw new VoicePreparationFailed(state.error);
          if (!playing) mark(state);
        }
        await pause(every, stop);
        if (stop.aborted) return;
        // A look that starts now, after Voice's last answer: never an older one.
        await Promise.race([sharedRead(readVoices, server), stopped]);
        state = sharedLatest(readVoices, server)?.defaults?.[language];
        if (typeof state !== "object") return;
      }
    }

    let at = 0;
    let failed: unknown;
    for (const action of tiers) {
      if (signal.aborted) break;
      const tier = new AbortController();
      const cancel = () => tier.abort();
      signal.addEventListener("abort", cancel, { once: true });
      const say = async (index: number) => {
        for (;;) {
          const said = (await runAction(
            VOICE,
            action,
            {
              text: phrases[index],
              ...(action === "speak" ? { actor_id: item.actorId } : {}),
              // The agent's voice is told the language only when the text says it.
              ...(action === "speak_default" || written ? { language } : {}),
            },
            server,
            tier.signal,
          )) as Speech | { preparing: StandardVoice };
          if (!("preparing" in said)) return said;
          await ready(said.preparing, tier.signal);
          if (tier.signal.aborted) throw new Error("Stopped");
        }
      };
      const prepare = (index: number) => {
        const call = say(index);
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
          mark();
          playing = true;
          try {
            await play(piece, tier.signal);
          } finally {
            playing = false;
          }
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
      // How far the voice it waits for is prepared, while it reads.
      const mark = (preparing?: VoicePreparation) => {
        const was = reading.now.preparing;
        if (
          active !== reading ||
          (preparing?.done === was?.done && preparing?.total === was?.total)
        )
          return;
        reading.now = preparing
          ? {
              ...item,
              preparing: { done: preparing.done, total: preparing.total },
            }
          : item;
        changed();
      };
      const done = Promise.race([
        stopped,
        Promise.resolve().then(() => perform(item, controller.signal, mark)),
      ]).finally(() => {
        if (active === reading) {
          active = undefined;
          changed();
        }
      });
      const reading: NonNullable<typeof active> = {
        item,
        now: item,
        stop: () => controller.abort(),
        done,
      };
      active = reading;
      changed();
      return done;
    },
    stop() {
      if (!active) return;
      active.stop();
      active = undefined;
      changed();
    },
    getSnapshot: () => active?.now,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
