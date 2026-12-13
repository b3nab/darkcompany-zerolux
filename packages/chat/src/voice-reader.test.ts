import { afterEach, expect, test } from "bun:test";
import { setKernelFetch } from "./client";
import type { VoicePreparation } from "./voice";
import {
  createVoiceReader,
  NoVoiceAvailable,
  readableBlock,
  speechSentences,
  textLanguage,
  VoicePreparationFailed,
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

/**
 * Voice preparing the English standard voice: `speak_default` says how far it is until `looks`
 * (what `voices` answers, one each time) reaches true; then it speaks. Every action asked is kept.
 */
function preparingKernel(looks: (boolean | VoicePreparation)[]) {
  const asked: string[] = [];
  let ready = false;
  setKernelFetch(async (url, init) => {
    const action = String(url).split("/").pop()!;
    asked.push(action);
    if (action === "voices") {
      const state = looks.length > 1 ? looks.shift()! : looks[0]!;
      ready = state === true;
      return Response.json({ result: { voices: [], defaults: { en: state } } });
    }
    const { text, language } = JSON.parse(String(init?.body));
    if (!ready)
      return Response.json({
        result: { language, preparing: { done: 0, total: 0 } },
      });
    return Response.json({
      result: { audio: btoa(text), type: "audio/wav", language, seconds: 1 },
    });
  });
  return asked;
}

test("a standard voice that exists but is not ready is asked for: the reading waits, being prepared and how far, then reads", async () => {
  const asked = preparingKernel([
    { done: 0, total: 4 },
    { done: 2, total: 4 },
    true,
  ]);
  const heard: string[] = [];
  const reader = createVoiceReader({
    kernel,
    every: 1,
    capabilities: () => ({ defaults: { en: false } }),
    play: async (piece) => {
      heard.push(atob(piece.audio));
    },
  });
  const seen: (VoicePreparation | undefined)[] = [];
  reader.subscribe(() => seen.push(reader.getSnapshot()?.preparing));
  expect(await reader.read({ ...item, actorId: undefined })).toBe(true);
  expect(heard).toEqual(speechSentences(item.text, "en"));
  // It waited as a reading being prepared, never as a failure, and was heard without it.
  expect(seen).toContainEqual({ done: 2, total: 4 });
  expect(seen.at(-1)).toBeUndefined();
  expect(asked.filter((action) => action === "speak_default")).toHaveLength(
    heard.length + 1,
  );
});

test("a reading stopped while its voice is prepared ends at once and looks no more", async () => {
  const asked = preparingKernel([{ done: 1, total: 4 }]);
  const reader = createVoiceReader({
    kernel,
    every: 1,
    capabilities: () => ({ defaults: { en: false } }),
    play: async () => {},
  });
  const done = reader.read({ ...item, actorId: undefined });
  while (!reader.getSnapshot()?.preparing)
    await new Promise((resolve) => setTimeout(resolve, 1));
  reader.stop();
  expect(await done).toBe(false);
  expect(reader.getSnapshot()).toBeUndefined();
  await new Promise((resolve) => setTimeout(resolve, 20));
  const after = asked.length;
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(asked).toHaveLength(after);
});

test("a preparation that stops fails the reading with Voice's reason; reading again asks for the voice again", async () => {
  const stopped = { done: 1, total: 4, error: "fixture reason" };
  const asked = preparingKernel([stopped]);
  const reader = createVoiceReader({
    kernel,
    every: 1,
    capabilities: () => ({ defaults: { en: false } }),
    play: async () => {},
  });
  const failure = await reader
    .read({ ...item, actorId: undefined })
    .catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(VoicePreparationFailed);
  expect((failure as Error).message).toBe(stopped.error);
  expect(reader.getSnapshot()).toBeUndefined();
  const before = asked.filter((action) => action === "speak_default").length;
  await reader.read({ ...item, key: "k2", actorId: undefined }).catch(() => {});
  expect(asked.filter((action) => action === "speak_default").length).toBe(
    before + 1,
  );
});

test("while a phrase plays, the reading never says it waits for its voice, even when the next one does", async () => {
  // The voice was ready for the first phrase and is prepared again before the second.
  let ready = true;
  setKernelFetch(async (url, init) => {
    const action = String(url).split("/").pop()!;
    if (action === "voices")
      return Response.json({
        result: {
          voices: [],
          defaults: { en: ready || { done: 1, total: 4 } },
        },
      });
    const { text, language } = JSON.parse(String(init?.body));
    if (!ready)
      return Response.json({
        result: { language, preparing: { done: 1, total: 4 } },
      });
    // Once it has said the first phrase, its files are gone.
    if (text === "First.") ready = false;
    return Response.json({
      result: { audio: btoa(text), type: "audio/wav", language, seconds: 1 },
    });
  });
  let release!: () => void;
  const playing: string[] = [];
  const said: (boolean | undefined)[] = [];
  const reader = createVoiceReader({
    kernel,
    every: 1,
    capabilities: () => ({ defaults: { en: true } }),
    play: async (piece) => {
      playing.push(atob(piece.audio));
      if (playing.length === 1)
        await new Promise<void>((resolve) => (release = resolve));
    },
  });
  reader.subscribe(() => {
    if (playing.length === 1) said.push(!!reader.getSnapshot()?.preparing);
  });
  const done = reader.read({ ...item, actorId: undefined });
  while (!release) await new Promise((resolve) => setTimeout(resolve, 1));
  // The second phrase is asked for while the first plays, and waits.
  await new Promise((resolve) => setTimeout(resolve, 30));
  expect(said).not.toContain(true);
  ready = true;
  release();
  expect(await done).toBe(true);
  expect(playing).toEqual(speechSentences(item.text, "en"));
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
