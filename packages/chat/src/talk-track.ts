import { currentStep } from "./session-events";
import type { SessionBlock } from "./session-events";
import type { Talk, Talks } from "./talk";
import { toolPhrase, toolView } from "./tool-view";

/** Whose turn it was for a while in a talk, and what came of it. */
export interface TalkLeg {
  who: "human" | "agent";
  /** A voice, its work, or nobody speaking while it is that one's turn. */
  kind: "voice" | "work" | "quiet";
  from: number;
  to?: number;
  /** How loud the voice was, every `TRACK_EVERY` milliseconds. */
  levels: number[];
}
/** A talk from its start, one leg after the other. */
export interface TalkTrack {
  legs: readonly TalkLeg[];
  /** Its session works, or no longer: what a talk does not say of itself. */
  works(now: boolean): void;
}
export const TRACK_EVERY = 80;

const tracks = new WeakMap<Talks, TalkTrack>();

/** The track of a client's talk: kept from its start to its end, whoever looks at it. */
export function trackOf(talks: Talks): TalkTrack {
  const kept = tracks.get(talks);
  if (kept) return kept;
  let legs: TalkLeg[] = [];
  let working = false;
  let session: string | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  const now = (talk: Talk): Pick<TalkLeg, "who" | "kind"> => {
    if (talk.turn === "speaking") return { who: "agent", kind: "voice" };
    if (talk.turn === "hearing") return { who: "human", kind: "voice" };
    if (talk.asks || talk.error) return { who: "human", kind: "quiet" };
    if (working || talk.turn === "sending")
      return { who: "agent", kind: "work" };
    return { who: "human", kind: "quiet" };
  };
  const turn = () => {
    const talk = talks.getSnapshot();
    if (!talk || talk.session !== session) {
      legs = [];
      session = talk?.session;
    }
    if (!talk) {
      clearInterval(timer);
      timer = undefined;
      return;
    }
    const next = now(talk);
    const last = legs.at(-1);
    if (last?.who !== next.who || last.kind !== next.kind) {
      const at = Date.now();
      if (last) last.to = at;
      legs.push({ ...next, from: at, levels: [] });
    }
    timer ??= setInterval(() => {
      const leg = legs.at(-1);
      if (leg?.kind === "voice") leg.levels.push(talks.level());
    }, TRACK_EVERY);
  };
  talks.subscribe(turn);
  turn();
  const track: TalkTrack = {
    get legs() {
      return legs;
    },
    works(next) {
      if (next === working) return;
      working = next;
      turn();
    },
  };
  tracks.set(talks, track);
  return track;
}

/** What a session does now, read at a glance: a file by its name, and not by all its folders. */
export const talkDoing = (blocks: SessionBlock[]) =>
  currentStep(blocks)?.replace(/(?:[A-Za-z]:)?[\\/](?:[^\s\\/]+[\\/])+/g, "");

/** What a session did, and when: the stations of a talk. */
export const talkStops = (
  blocks: SessionBlock[],
): { key: string; at: number; label: string }[] =>
  blocks.flatMap((one) => {
    if (one.kind !== "tool" || !one.time) return [];
    const view = toolView(one.name, one.input);
    const { verb, subject } = toolPhrase(view, !one.result && !one.stopped);
    // A command by its first two words; a file by its name.
    const command = view.kind === "command";
    const short = command
      ? subject?.split(/\s/).slice(0, 2).join(" ")
      : subject?.split(/[/\\]/).at(-1);
    return [
      {
        key: one.key,
        at: Date.parse(one.time),
        label: !short ? verb : command ? short : `${verb} ${short}`,
      },
    ];
  });
