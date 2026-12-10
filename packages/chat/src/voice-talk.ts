import { transcribe, type Recorder } from "./voice";

type Mode = "hold" | "hands-free";
type Phase = "idle" | "opening" | "listening" | "transcribing" | "sending";
/**
 * What was said, where it goes; `stopped` when the line stopped first: then it is kept. A
 * recording that could not be turned into text is given to `hold`, where there is one.
 */
type Deliver = ((said: string, stopped?: boolean) => Promise<unknown>) & {
  hold?: (audio: Blob) => Promise<void>;
};
interface Capture {
  mode: Mode;
  deliver: Deliver;
  abort: AbortController;
  opened: Promise<void>;
  ending?: Promise<void>;
  lastSound?: number;
  /** Stopped after words were said: they are turned into text and kept, not sent. */
  stopped?: boolean;
}

/** One microphone per line. Its recorder and playback interruption belong to the client. */
export function createVoiceTalk({
  recorder,
  begin,
  interrupt,
  kernel,
  recognize = (audio, signal) => transcribe(audio, kernel, signal),
  now = Date.now,
}: {
  recorder: Recorder;
  /** Bind this utterance to its destination. Return undefined for a secret/on-screen answer. */
  begin: (mode: Mode) => Deliver | undefined;
  interrupt?: () => void;
  kernel?: string;
  recognize?: (audio: Blob, signal: AbortSignal) => Promise<string>;
  now?: () => number;
}) {
  let phase: Phase = "idle";
  let current: Capture | undefined;
  const listeners = new Set<() => void>();
  const change = (next: Phase) => {
    phase = next;
    listeners.forEach((listen) => listen());
  };
  function close(turn: Capture) {
    if (current !== turn) return;
    current = undefined;
    change("idle");
  }

  async function start(mode: Mode) {
    if (current) return;
    const deliver = begin(mode);
    if (!deliver) return;
    if (mode === "hold") interrupt?.();
    const turn: Capture = {
      mode,
      deliver,
      abort: new AbortController(),
      opened: Promise.resolve().then(() => recorder.start()),
    };
    current = turn;
    change("opening");
    try {
      await turn.opened;
      if (!turn.abort.signal.aborted) change("listening");
    } catch (error) {
      close(turn);
      if (!turn.abort.signal.aborted) throw error;
    }
  }

  function finish(): Promise<void> {
    const turn = current;
    if (!turn || turn.abort.signal.aborted) return Promise.resolve();
    return (turn.ending ??= end(turn));
  }
  async function end(turn: Capture) {
    const signal = turn.abort.signal;
    let rearm = false;
    try {
      await turn.opened;
      if (signal.aborted) return;
      change("transcribing");
      const audio = await recorder.stop();
      if (audio?.size && !signal.aborted) {
        const said = (
          await recognize(audio, signal).catch(async (error: unknown) => {
            // Not turned into text: the recording waits where its words were going.
            if (!signal.aborted)
              await turn.deliver.hold?.(audio).catch(() => undefined);
            throw error;
          })
        ).trim();
        if (said && !signal.aborted) {
          change("sending");
          if (!signal.aborted) await turn.deliver(said, turn.stopped);
        }
      }
      rearm = turn.mode === "hands-free" && !signal.aborted && !turn.stopped;
    } catch (error) {
      if (!signal.aborted) throw error;
    } finally {
      // Cancellation owns the release when it raced with opening.
      if (!signal.aborted) close(turn);
    }
    if (rearm && !current) await start("hands-free");
  }

  async function cancel() {
    const turn = current;
    if (!turn || turn.abort.signal.aborted) return;
    turn.abort.abort();
    try {
      if (phase === "opening" || phase === "listening") {
        await turn.opened;
        await recorder.cancel();
      }
      // A pending stop must release its recorder before another turn may open it.
      if (phase === "transcribing") await turn.ending;
    } finally {
      close(turn);
    }
  }

  /**
   * Ends the turn without sending: words already said are turned into text and kept by their
   * destination; with none said yet, nothing is kept.
   */
  function stop() {
    const turn = current;
    if (!turn || turn.abort.signal.aborted) return Promise.resolve();
    const said =
      !!turn.ending ||
      (phase === "listening" &&
        (turn.mode === "hold" || turn.lastSound !== undefined));
    if (!said) return cancel();
    turn.stopped = true;
    return finish();
  }

  return {
    start,
    finish,
    /** Drops the turn: what it heard goes nowhere. */
    cancel,
    stop,
    /** Feed normalized recorder levels (0–1) while listening, including silent samples. */
    async sample(level: number) {
      const turn = current;
      if (
        !turn ||
        turn.mode !== "hands-free" ||
        phase !== "listening" ||
        turn.ending ||
        turn.abort.signal.aborted
      )
        return;
      if (level >= (turn.lastSound === undefined ? 0.3 : 0.18)) {
        if (turn.lastSound === undefined) {
          const deliver = begin(turn.mode);
          if (!deliver) return cancel();
          turn.deliver = deliver;
          interrupt?.();
        }
        turn.lastSound = now();
      } else if (
        turn.lastSound !== undefined &&
        now() - turn.lastSound >= 750
      ) {
        await finish();
      }
    },
    getSnapshot: () => phase,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
