import type { RecordOf } from "./session-events";
import type { Chat } from "./useChat";
import type { NativeIdentity } from "./inputs";
import { draftOf, saveDraft } from "./drafts";
import { dictated } from "./voice";

export interface VoiceDestination extends RecordOf {
  title: string;
  agent?: string;
  /** Harness identity from discovery, for a native attach recovered after restart. */
  nativeIdentity?: NativeIdentity;
}

export interface VoiceAddressBook {
  /** The current workspace's sessions, most recently active first. */
  sessions: readonly VoiceDestination[];
  screen?: RecordOf;
  lastRead?: { record: RecordOf; at: number };
}

const same = (target: RecordOf, other?: RecordOf) =>
  target.sessionId === other?.sessionId && !!target.native === !!other.native;

const commands = {
  next: ["next", "avanti"],
  repeat: ["repeat", "ripeti"],
  skip: ["skip", "salta"],
  stop: ["stop", "ferma"],
  later: ["later", "dopo"],
  waiting: ["what's waiting", "cosa c'è in coda"],
  stopListening: ["stop listening", "smetti di ascoltare"],
} as const;
export type VoiceLineCommand = keyof typeof commands;

export type VoiceRoute =
  | { kind: "input"; target: VoiceDestination; text: string }
  | { kind: "line"; command: VoiceLineCommand }
  | { kind: "unaddressed"; text: string }
  | { kind: "empty" };

/** A spoken title can have spaces where its written form has punctuation. */
function prefixLength(text: string, name?: string) {
  const words = name?.normalize("NFC").match(/[\p{L}\p{M}\p{N}]+/gu);
  if (!words?.length) return 0;
  return (
    new RegExp(
      "^" + words.join("[\\s\\p{P}]+") + "(?=$|[\\s\\p{P}])",
      "iu",
    ).exec(text)?.[0].length ?? 0
  );
}

/** How long after a reading what is said answers the session it came from. */
export const REPLY_WINDOW_MS = 8000;

/**
 * Where words without a name go, from the instant speech began: the session just read, for
 * a few seconds after its reading, otherwise the one on the screen.
 */
export function voiceDestination(book: VoiceAddressBook, startedAt: number) {
  const { sessions, screen, lastRead } = book;
  const replyAge = lastRead ? startedAt - lastRead.at : Infinity;
  return (
    (replyAge >= 0 && replyAge <= REPLY_WINDOW_MS
      ? sessions.find((s) => same(s, lastRead?.record))
      : undefined) ?? sessions.find((s) => same(s, screen))
  );
}

/** Resolve from the instant speech began, even if recognition takes several seconds. */
export function voiceRoute(
  said: string,
  book: VoiceAddressBook,
  startedAt: number,
): VoiceRoute {
  let text = said.trim().normalize("NFC");
  if (!text) return { kind: "empty" };
  const { sessions, screen, lastRead } = book;
  const named = sessions
    .map((target) => ({
      target,
      length: Math.max(
        prefixLength(text, target.title),
        prefixLength(text, target.agent),
      ),
    }))
    .filter((match) => match.length);
  const longest = Math.max(0, ...named.map((m) => m.length));
  const candidates = named
    .filter((match) => match.length === longest)
    .map((m) => m.target);
  const target = candidates.length
    ? (candidates.find((s) => same(s, screen)) ??
      candidates.find((s) => same(s, lastRead?.record)) ??
      candidates[0])
    : voiceDestination(book, startedAt);
  if (longest) text = text.slice(longest).replace(/^[\s,:;.!?–—-]+/u, "");
  if (!text) return { kind: "empty" };
  const words = text
    .toLowerCase()
    .replace(/’/g, "'")
    .replace(/[.!?]+$/, "")
    .trim();
  if (!longest && commands.stopListening.some((phrase) => phrase === words))
    return { kind: "line", command: "stopListening" };
  if (target) return { kind: "input", target, text };
  for (const command of Object.keys(commands) as VoiceLineCommand[])
    if (commands[command].some((phrase) => phrase === words))
      return { kind: "line", command };
  return { kind: "unaddressed", text };
}

/** Bind the destination, account's draft store and Composer at the start of this utterance. */
export function sessionVoiceTurn(
  book: VoiceAddressBook,
  chat: Pick<Chat, "input">,
  line: { draftKey: string; command: (command: VoiceLineCommand) => unknown },
  at = Date.now(),
) {
  const captured: VoiceAddressBook = {
    sessions: book.sessions.map((s) => ({ ...s })),
    screen: book.screen && { ...book.screen },
    lastRead: book.lastRead && {
      record: { ...book.lastRead.record },
      at: book.lastRead.at,
    },
  };
  return async (said: string) => {
    const route = voiceRoute(said, captured, at);
    switch (route.kind) {
      case "input":
        return chat.input(route.target, route.text, "queue");
      case "line":
        return line.command(route.command);
      case "unaddressed":
        saveDraft(line.draftKey, dictated(draftOf(line.draftKey), route.text));
    }
  };
}
