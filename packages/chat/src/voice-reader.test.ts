import { afterEach, expect, test } from "bun:test";
import { setKernelFetch } from "./client";
import {
  createVoiceReader,
  NoVoiceAvailable,
  readableBlock,
  speechSentences,
  textLanguage,
} from "./voice-reader";
import type { VoiceReading } from "./voice-reader";

const item: VoiceReading = {
  session: "s1",
  key: "k1",
  text: "First. Second! Third?",
  locale: "en-GB",
  actorId: "a1",
};
const kernel = "http://example.test";

afterEach(() => setKernelFetch());

/** The kernel's Voice actions as a fake answers them: each call kept, each text echoed. */
function voiceKernel(
  fails: (action: string, text: string) => boolean = () => false,
) {
  const asked: { action: string; text: string; language?: string }[] = [];
  setKernelFetch(async (url, init) => {
    const action = String(url).split("/").pop()!;
    const { text, language } = JSON.parse(String(init?.body));
    asked.push({ action, text, language });
    if (fails(action, text)) throw new Error(`${action} failed`);
    return Response.json({
      result: {
        audio: btoa(unescape(encodeURIComponent(text))),
        type: "audio/wav",
        language,
        seconds: 1,
      },
    });
  });
  return asked;
}
const said = (audio: string) => decodeURIComponent(escape(atob(audio)));

test("without a voice of Voice nothing is read: the reading fails and asks nothing of the kernel", async () => {
  let posts = 0;
  setKernelFetch(async () => {
    posts++;
    throw new Error();
  });
  const heard: string[] = [];
  for (const capabilities of [
    undefined,
    () => ({}),
    () => ({ voices: [{ actor_id: "other" }], defaults: { it: true } }),
  ]) {
    const reader = createVoiceReader({
      kernel,
      capabilities,
      play: async (piece) => {
        heard.push(piece.audio);
      },
    });
    const snapshots: (VoiceReading | undefined)[] = [];
    const unsubscribe = reader.subscribe(() =>
      snapshots.push(reader.getSnapshot()),
    );
    // English words on an English device, for an agent with no voice and no English standard voice.
    await expect(reader.read(item)).rejects.toBeInstanceOf(NoVoiceAvailable);
    unsubscribe();
    expect(snapshots.at(-1)).toBeUndefined();
  }
  expect(posts).toBe(0);
  expect(heard).toHaveLength(0);
});

test("a text is read in the language it is written in, whatever the device's", async () => {
  const asked = voiceKernel();
  const heard: string[] = [];
  const reader = createVoiceReader({
    kernel,
    capabilities: () => ({ defaults: { it: true, en: true } }),
    play: async (piece) => {
      heard.push(said(piece.audio));
    },
  });
  const italian = {
    ...item,
    text: "Ho finito la Release. È stata pubblicata e installata.",
    actorId: undefined,
  };
  expect(await reader.read(italian)).toBe(true);
  expect(asked.map((one) => [one.action, one.language])).toEqual([
    ["speak_default", "it"],
    ["speak_default", "it"],
  ]);
  expect(heard).toEqual(speechSentences(italian.text, "it"));
  asked.length = 0;
  // An agent's own voice is told the language the text says, and only then.
  const agent = createVoiceReader({
    kernel,
    capabilities: () => ({ voices: [{ actor_id: "a1" }] }),
    play: async () => {},
  });
  expect(await agent.read({ ...italian, actorId: "a1" })).toBe(true);
  expect(await agent.read({ ...item, text: "Release 1.2: ok." })).toBe(true);
  expect(asked.map((one) => [one.action, one.language])).toEqual([
    ["speak", "it"],
    ["speak", "it"],
    ["speak", undefined],
  ]);
});

test("a voice that fails hands the rest to the next, never replaying what was heard; when all fail, the reading fails", async () => {
  const asked = voiceKernel(
    (action, text) => action === "speak" && text === "Second!",
  );
  const heard: string[] = [];
  const reader = createVoiceReader({
    kernel,
    capabilities: () => ({
      voices: [{ actor_id: "a1" }],
      defaults: { en: true },
    }),
    play: async (piece) => {
      heard.push(said(piece.audio));
    },
  });
  expect(await reader.read(item)).toBe(true);
  expect(heard).toEqual(speechSentences(item.text, "en"));
  expect(asked.map((one) => one.action)).toEqual([
    "speak",
    "speak",
    "speak_default",
    "speak_default",
  ]);

  heard.length = 0;
  voiceKernel((_, text) => text === "Third?");
  await expect(reader.read({ ...item, key: "k2" })).rejects.toThrow();
  expect(heard).toEqual(speechSentences(item.text, "en").slice(0, 2));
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

test("the language of a text comes from its prose, not from its code or addresses", () => {
  expect(
    textLanguage(
      "Ho tolto la voce del dispositivo: ora si legge solo con quella dell'agente.",
    ),
  ).toBe("it");
  expect(
    textLanguage("The release is published and it was installed on the Mac."),
  ).toBe("en");
  expect(
    textLanguage(
      "Fatto, è in main.\n```ts\nif (this is not the way) return it for all of them;\n```\nVedi https://example.test/the/path/for/it",
    ),
  ).toBe("it");
  expect(textLanguage("OK 1.2.3")).toBeUndefined();
});

test("stop aborts pending prefetch, ends playback and resolves even when a transport ignores abort", async () => {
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
});

test("reading another text ends the one that plays and settles its caller", async () => {
  voiceKernel();
  let started!: () => void;
  const playingFirst = new Promise<void>((r) => (started = r));
  let calls = 0;
  const reader = createVoiceReader({
    kernel,
    capabilities: () => ({ defaults: { en: true } }),
    play: async (_, signal) => {
      if (calls++) return;
      started();
      await new Promise<void>((resolve) =>
        signal.addEventListener("abort", () => resolve(), { once: true }),
      );
    },
  });
  const old = reader.read(item);
  await playingFirst;
  const next = reader.read({ ...item, session: "s2", text: "Done." });
  expect(await old).toBe(false);
  expect(await next).toBe(true);
});
