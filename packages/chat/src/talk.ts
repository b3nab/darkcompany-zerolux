import { createContext, useContext, useSyncExternalStore } from "react";

/** Who has the turn in a talk, or what it waits for. */
export type TalkTurn =
  /** The microphone is being opened, or the talk found again after the connection was lost. */
  | "opening"
  | "lost"
  /** Nobody speaks, and the microphone is open. */
  | "listening"
  /** The person speaks. */
  | "hearing"
  /** What they said, on its way to the session. */
  | "sending"
  /** The session speaks. */
  | "speaking";

/** A person talking with a session: its voice beside its own conversation. */
export interface Talk {
  session: string;
  turn: TalkTurn;
  /** The person closed the microphone. */
  muted: boolean;
  /** The session's answers are written and not read. */
  silent: boolean;
  /** What was just said, or what is being read, a sentence at a time. */
  words?: string;
  /** The voice is being prepared, the first time: how far. */
  preparing?: number;
  /** The session asks for something one can say: a permission, or a choice. */
  asks?: "permission" | "question";
  /** Another session that waits for its person. */
  waits?: string;
  error?: { message: string; blocked?: boolean };
}

/** The one talk a client has at a time, and what can be done with it. */
export interface Talks {
  getSnapshot(): Talk | undefined;
  subscribe(listen: () => void): () => void;
  /** Talks with a session: one under way with another moves here. */
  start(session: string): void;
  end(): void;
  mute(muted: boolean): void;
  silence(silent: boolean): void;
  /** Stops what is being read; the session's work goes on. */
  skip(): void;
  /** While muted, talks for as long as it is held. */
  hold(held: boolean): void;
  /** How loud whoever has the turn is, from 0 to 1. */
  level(): number;
  /** How far the sentence being read is, from 0 to 1. */
  progress(): number;
}

/** The talks of the workspace open, where this client can have them. */
export const TalksContext = createContext<Talks | undefined>(undefined);
export const useTalks = () => useContext(TalksContext);

const never = () => () => {};
const none = () => undefined;

/** The talk under way, whatever session it is with. */
export function useTalk() {
  const talks = useTalks();
  return useSyncExternalStore(
    talks?.subscribe ?? never,
    talks?.getSnapshot ?? none,
    none,
  );
}

/** Whether the microphone is open: what one says is heard. */
export const talkOpen = (talk: Talk) =>
  !talk.muted && !talk.error && talk.turn !== "opening" && talk.turn !== "lost";

/** What a talk does now, in a few words, where neither side's are shown. */
export function talkState(talk: Talk): string {
  if (talk.error) return talk.error.message;
  if (talk.preparing !== undefined)
    return `Preparing the voice ${talk.preparing}%`;
  switch (talk.turn) {
    case "opening":
      return "Connecting";
    case "lost":
      return "Reconnecting";
    case "sending":
      return "Sending";
    case "speaking":
      return "Speaking";
  }
  if (talk.muted) return "Muted";
  if (talk.asks)
    return talk.asks === "permission"
      ? "Say allow, or deny"
      : "Say your answer";
  return "Listening";
}

/** Of an answer, what is shown and not read aloud: its first table, or its first code. */
const SHOWN = /(^\|.*\|\n\|[ :|-]+\|(?:\n\|.*)*)|(^```[\s\S]*?^```)/m;
export const unheardOf = (answer: string): string | undefined =>
  SHOWN.exec(answer)?.[0];
