import { afterEach, expect, test } from "bun:test";
import { setKernelFetch } from "./client";
import {
  browserSpeech,
  createVoiceReader,
  readableBlock,
  speechSentences,
} from "./voice-reader";
import type { DeviceSpeech, VoiceReading } from "./voice-reader";

const item: VoiceReading = {
  session: "s1",
  key: "k1",
  text: "First. Second! Third?",
  locale: "en-GB",
  actorId: "a1",
};
const kernel = "http://example.test";

afterEach(() => setKernelFetch());

function fakeDevice() {
  const spoken: { text: string; language: string }[] = [];
  return {
    spoken,
    voices: () => [{ language: "en-GB" }],
    async speak(text: string, language: string) {
      spoken.push({ text, language });
    },
    cancel() {},
  } satisfies DeviceSpeech & { spoken: typeof spoken };
}

test("a client without Voice reads only prose locally and reports the identity until completion", async () => {
  let posts = 0;
  setKernelFetch(async () => {
    posts++;
    throw new Error();
  });
  const device = fakeDevice();
  const reader = createVoiceReader({ device });
  const reading = {
    ...item,
    text: "A [title](https://one.invalid).\n```ts\nnot-to-speak\n```\nEnd `not-to-speak`.",
  };
  const snapshots: (VoiceReading | undefined)[] = [];
  const unsubscribe = reader.subscribe(() =>
    snapshots.push(reader.getSnapshot()),
  );
  const first = reader.read(reading);
  const duplicate = reader.read(reading);
  expect(await first).toBe(true);
  expect(await duplicate).toBe(true);
  unsubscribe();
  expect(snapshots).toEqual([reading, undefined]);
  expect(device.spoken.filter((s) => s.text.includes("title"))).toHaveLength(1);
  expect(
    device.spoken.some(
      (s) => s.text.includes("not-to-speak") || s.text.includes("invalid"),
    ),
  ).toBe(false);
  expect(posts).toBe(0);
});

test("code, tool results and reasoning never enter the speech inputs; long words respect the provider limit", () => {
  expect(
    readableBlock({
      kind: "tool",
      key: "1",
      time: null,
      id: "c",
      name: "test",
      input: {},
      result: { at: 1, time: null, output: 19, error: false },
    }),
  ).toBeUndefined();
  expect(
    readableBlock({ kind: "thinking", key: "2", time: null, text: "internal" }),
  ).toBeUndefined();
  const long = Array.from({ length: 3100 }, () => "𐐒").join("");
  const chunks = speechSentences(long, "en");
  expect(chunks.join("")).toBe(long);
  expect(
    chunks.every(
      (part) =>
        part.length <= 2000 && !/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/.test(part),
    ),
  ).toBe(true);
  const protectedText =
    "note\n~~~~js\nprivate\n~~~\nprivate\n~~~~\n[doc]: private\nMore [words][doc] \n    private\n```py\nprivate";
  expect(speechSentences(protectedText, "en").join(" ")).not.toContain(
    "private",
  );
});

test("the first sentence missed by each remote tier is retried and completed sentences are never replayed", async () => {
  const device = fakeDevice();
  const asked: string[] = [];
  setKernelFetch(async (url, init) => {
    const action = String(url).split("/").pop()!;
    const { text, language } = JSON.parse(String(init?.body));
    expect(language).toBe("en");
    asked.push(action);
    if (
      (action === "speak" && text === "Second!") ||
      (action === "speak_default" && text === "Third?")
    )
      throw new Error();
    return Response.json({
      result: { audio: btoa(text), type: "audio/wav", language, seconds: 1 },
    });
  });
  const heard: string[] = [];
  const reader = createVoiceReader({
    device,
    kernel,
    capabilities: () => ({
      voices: [{ actor_id: "a1" }],
      defaults: { en: true },
    }),
    play: async (piece) => {
      heard.push(atob(piece.audio));
    },
  });
  expect(await reader.read(item)).toBe(true);
  expect([...heard, ...device.spoken.map((s) => s.text)]).toEqual(
    speechSentences(item.text, item.locale),
  );
  expect(asked).toEqual(["speak", "speak", "speak_default", "speak_default"]);
  expect(device.spoken).toHaveLength(1);
});

test("stop aborts pending prefetch, ends playback and resolves even when a transport ignores abort", async () => {
  const device = fakeDevice();
  const signals: AbortSignal[] = [];
  let started!: () => void;
  const playing = new Promise<void>((r) => (started = r));
  let plays = 0;
  setKernelFetch(async (_, init) => {
    signals.push(init!.signal!);
    if (signals.length === 2) await new Promise(() => {});
    return Response.json({
      result: { audio: "AA==", type: "audio/wav", language: "en", seconds: 1 },
    });
  });
  let playback: AbortSignal | undefined;
  const reader = createVoiceReader({
    device,
    kernel,
    capabilities: () => ({ defaults: { en: true } }),
    play: async (_, signal) => {
      plays++;
      playback = signal;
      started();
      await new Promise(() => {});
    },
  });
  const done = reader.read(item);
  await playing;
  reader.stop();
  expect(await done).toBe(false);
  expect(signals).toHaveLength(2);
  expect(signals.every((s) => s.aborted)).toBe(true);
  expect(playback!.aborted).toBe(true);
  expect(plays).toBe(1);
  expect(device.spoken).toHaveLength(0);
});

test("interrupting a device reading settles its caller and releases the next reading", async () => {
  const device = fakeDevice();
  let started!: () => void;
  const speaking = new Promise<void>((r) => (started = r));
  let calls = 0,
    cancels = 0;
  device.speak = async () => {
    if (!calls++) {
      started();
      await new Promise(() => {});
    }
  };
  device.cancel = () => {
    cancels++;
  };
  const reader = createVoiceReader({ device });
  const old = reader.read(item);
  await speaking;
  const next = reader.read({ ...item, session: "s2", text: "Done." });
  expect(await old).toBe(false);
  expect(await next).toBe(true);
  expect(cancels).toBe(1);
});

test("browser voice inventory reflects newly available local voices", async () => {
  const voices: SpeechSynthesisVoice[] = [];
  const speech = browserSpeech({ getVoices: () => voices } as SpeechSynthesis);
  expect(await speech.voices()).toHaveLength(0);
  voices.push(
    { localService: false, lang: "en-US" } as SpeechSynthesisVoice,
    { localService: true, lang: "it-IT" } as SpeechSynthesisVoice,
  );
  expect(await speech.voices()).toEqual([{ language: "it-IT" }]);
});
