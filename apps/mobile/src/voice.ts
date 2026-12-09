import { useSyncExternalStore } from "react";
import { Alert } from "react-native";
import {
  createAudioPlayer,
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from "expo-audio";
import type { AudioPlayer } from "expo-audio";
import { File as Saved, Paths } from "expo-file-system";
import {
  audioLevel,
  errorMessage,
  MicrophoneAccessBlocked,
} from "@zerolux/chat";
import type { Recorder } from "@zerolux/chat";

/** A file on this phone as the `File` Storage takes. */
export async function asFile(uri: string, name: string, type?: string) {
  const blob = await (await fetch(uri)).blob();
  return new File([blob], name, { type: type ?? blob.type });
}

/**
 * What the app plays is heard with the phone's switch on silent too: an agent's voice, the
 * standard one or the phone's own. Also how a recording lets go of the microphone.
 */
export const playAloud = () => setAudioModeAsync({ playsInSilentMode: true });

// The recording also tells how loud the microphone hears.
const RECORDING = { ...RecordingPresets.HIGH_QUALITY, isMeteringEnabled: true };

/** Records from the microphone: one recording at a time, kept until stopped or dropped. */
export function useRecorder(): Recorder & {
  seconds: number;
  /** How loud it hears now, from 0 to 1; read as often as it is drawn. */
  level(): number;
} {
  const recorder = useAudioRecorder(RECORDING);
  const state = useAudioRecorderState(recorder, 250);
  const release = playAloud;
  return {
    seconds: Math.floor(state.durationMillis / 1000),
    level: () => audioLevel(recorder.getStatus().metering ?? -160),
    async start() {
      if (!(await requestRecordingPermissionsAsync()).granted)
        throw new MicrophoneAccessBlocked();
      await setAudioModeAsync({
        playsInSilentMode: true,
        allowsRecording: true,
      });
      await recorder.prepareToRecordAsync();
      recorder.record();
    },
    /** Ends the recording and gives its audio. */
    async stop() {
      await recorder.stop();
      await release();
      return recorder.uri ? (await fetch(recorder.uri)).blob() : undefined;
    },
    /** Drops the recording. */
    async cancel() {
      if (state.isRecording) await recorder.stop();
      await release();
    },
  };
}

/** A piece of speech, its audio in base64. */
type Piece = { audio: string; type: string };

// One thing plays at a time in the whole app: a new one stops the one before.
let player: AudioPlayer | undefined;
let playing: { id: string; stop: AbortController } | undefined;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** What plays now, by the ID it was played with. */
export const usePlaying = () =>
  useSyncExternalStore(subscribe, () => playing?.id);

export function stopPlaying() {
  playing?.stop.abort();
  player?.pause();
  playing = undefined;
  changed();
}

/**
 * A piece of speech played to its end, or until `signal` stops it: also one stopped while its
 * file was being written.
 */
export async function playSpeech(piece: Piece, signal: AbortSignal) {
  if (signal.aborted) return;
  const file = new Saved(
    Paths.cache,
    `speech-${Date.now()}-${Math.random().toString(36).slice(2)}.${piece.type === "audio/wav" ? "wav" : "audio"}`,
  );
  file.create({ overwrite: true });
  await file.write(piece.audio, { encoding: "base64" });
  await playAloud();
  if (signal.aborted) return file.delete();
  player ??= createAudioPlayer();
  const sound = player;
  return new Promise<void>((resolve) => {
    const done = () => {
      update.remove();
      signal.removeEventListener("abort", stop);
      file.delete();
      resolve();
    };
    const stop = () => {
      sound.pause();
      done();
    };
    const update = sound.addListener(
      "playbackStatusUpdate",
      (status) => status.didJustFinish && done(),
    );
    signal.addEventListener("abort", stop);
    sound.replace({ uri: file.uri });
    sound.play();
  });
}

/** Plays pieces of speech one after another as they come; the same ID again stops them. */
export async function play(
  id: string,
  pieces: (signal: AbortSignal) => AsyncIterable<Piece> | Piece[],
) {
  const again = playing?.id === id;
  stopPlaying();
  if (again) return;
  const stop = new AbortController();
  playing = { id, stop };
  changed();
  try {
    for await (const piece of pieces(stop.signal)) {
      if (stop.signal.aborted) break;
      await playSpeech(piece, stop.signal);
    }
  } catch (e) {
    if (!stop.signal.aborted)
      Alert.alert("It can't be played", errorMessage(e));
  } finally {
    if (playing?.stop === stop) {
      playing = undefined;
      changed();
    }
  }
}
