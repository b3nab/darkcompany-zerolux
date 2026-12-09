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

/** Neither the agent's voice, the standard voice nor the device has a voice to read with. */
export class NoVoiceAvailable extends Error {
  constructor() {
    super("No local voice available.");
  }
}

export interface DeviceSpeech {
  voices():
    | readonly { language: string }[]
    | Promise<readonly { language: string }[]>;
  /** Resolves once the whole phrase has played. */
  speak(text: string, language: string): Promise<void>;
  cancel(): void;
}

/** Re-read the inventory on every use: a browser may discover voices after startup. */
export function browserSpeech(synth = globalThis.speechSynthesis) {
  const local = () => synth?.getVoices().filter((v) => v.localService) ?? [];
  let ended: (() => void) | undefined;
  local();
  return {
    voices: () => local().map((v) => ({ language: v.lang })),
    onVoicesChanged(listener: () => void) {
      synth?.addEventListener("voiceschanged", listener);
      return () => synth?.removeEventListener("voiceschanged", listener);
    },
    speak(text: string, language: string) {
      return new Promise<void>((resolve, reject) => {
        const voice = local().find((v) => v.lang === language);
        if (!voice) throw new NoVoiceAvailable();
        const phrase = new SpeechSynthesisUtterance(text);
        phrase.voice = voice;
        phrase.lang = voice.lang;
        ended = resolve;
        phrase.onend = resolveWithEnd;
        phrase.onerror = (event) => {
          if (ended === resolve) ended = undefined;
          reject(new Error(event.error));
        };
        function resolveWithEnd() {
          if (ended === resolve) ended = undefined;
          resolve();
        }
        synth.speak(phrase);
      });
    },
    cancel() {
      const finish = ended;
      ended = undefined;
      synth?.cancel();
      finish?.();
    },
  } satisfies DeviceSpeech & {
    onVoicesChanged(listener: () => void): () => void;
  };
}

/** A Console block the person can listen to manually. Tools and reasoning stay on screen. */
export const readableBlock = (block: SessionBlock) =>
  block.kind === "text" || block.kind === "input" ? block.text : undefined;

const baseLanguage = (locale: string) => locale.toLowerCase().split(/[-_]/)[0]!;
// The Voice action accepts at most 2,000 characters, including for a single long word.
const MAX_PHRASE = 2000;

/** Prose for every voice, prepared on the device even without an extension installed. */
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
  device: DeviceSpeech;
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
  device,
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
    const phrases = speechSentences(item.text, item.locale);
    if (!phrases.length || signal.aborted) return false;
    const { voices, defaults } = capabilities?.() ?? {};
    const language = baseLanguage(item.locale);
    const tiers: ("speak" | "speak_default")[] = [];
    if (item.actorId && voices?.some((v) => v.actor_id === item.actorId))
      tiers.push("speak");
    if (defaults?.[language]) tiers.push("speak_default");

    let at = 0;
    for (const action of tiers) {
      if (!play || signal.aborted) break;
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
            ...(action === "speak_default" || ["it", "en"].includes(language)
              ? { language }
              : {}),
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
      } catch {
        // The next tier starts with the first phrase that did not finish playing.
      } finally {
        cancel();
        signal.removeEventListener("abort", cancel);
      }
    }

    if (signal.aborted) return false;
    const inventory = await device.voices();
    if (signal.aborted) return false;
    const chosen =
      inventory.find(
        (v) => v.language.toLowerCase() === item.locale.toLowerCase(),
      ) ??
      inventory.find((v) => baseLanguage(v.language) === language) ??
      inventory[0];
    if (!chosen) throw new NoVoiceAvailable();
    const cancel = () => device.cancel();
    signal.addEventListener("abort", cancel, { once: true });
    try {
      for (; at < phrases.length; at++) {
        await device.speak(phrases[at]!, chosen.language);
        if (signal.aborted) return false;
      }
    } finally {
      signal.removeEventListener("abort", cancel);
    }
    return true;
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
