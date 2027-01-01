import {
  defineExtension,
  serve,
} from "../../../../../../packages/extension-sdk/src/index.ts";

const RATE = 24_000;
/** Half a second of a tone, 16-bit mono in base64. */
const TONE = Buffer.from(
  Int16Array.from({ length: RATE / 2 }, (_, i) =>
    Math.round(12000 * Math.sin((2 * Math.PI * 440 * i) / RATE)),
  ).buffer,
).toString("base64");

/** Each text said, held after its first half until the test lets it go on, or it is stopped. */
const held = new Map<string, (goes: boolean) => void>();
const stopped: string[] = [];
/** What a sound is told to be, and written as. */
let hears = { seconds: 1, text: "Words heard in the meeting." };
const text = { type: "string" } as const;
const speech = {
  type: "object",
  required: ["speech"],
  properties: { speech: text },
} as const;

await serve(
  defineExtension({
    actions: {
      transcribe: {
        title: "Transcribe",
        description: "Recording to text",
        async run() {
          return { text: hears.text, language: "en" };
        },
      },
      voiced: {
        title: "Voiced",
        description: "How many seconds of a sound hold a voice",
        async run() {
          return { seconds: hears.seconds };
        },
      },
      hears: {
        title: "Hears",
        description: "What the next sounds are",
        async run(input: typeof hears) {
          hears = input;
          return {};
        },
      },
      sentences: {
        title: "Sentences",
        description: "Text split into sentences",
        async run(input: { text: string }) {
          return { sentences: input.text.split(/(?<=[.!?])\s+/) };
        },
      },
      voices: {
        title: "Voices",
        description: "The standard one alone",
        async run() {
          return { voices: [], defaults: { it: true, en: true } };
        },
      },
      say: {
        title: "Say",
        description: "The first half of a text",
        input: {
          type: "object",
          required: ["text", "speech"],
          properties: { text, speech: text, language: text },
        },
        async run() {
          return { audio: TONE, rate: RATE, language: "en", done: false };
        },
      },
      say_more: {
        title: "Say more",
        description: "Its other half, once let go",
        input: speech,
        async run(input: { speech: string }) {
          const goes = await new Promise<boolean>((resolve) =>
            held.set(input.speech, resolve),
          );
          held.delete(input.speech);
          return { audio: goes ? TONE : "", done: true };
        },
      },
      say_stop: {
        title: "Stop saying",
        description: "The rest is not made",
        input: speech,
        async run(input: { speech: string }) {
          stopped.push(input.speech);
          held.get(input.speech)?.(false);
          return {};
        },
      },
      state: {
        title: "State",
        description: "How many texts are held, and how many were stopped",
        async run() {
          return { holding: held.size, stopped: stopped.length };
        },
      },
      go: {
        title: "Go on",
        description: "What is held goes on",
        async run() {
          for (const go of held.values()) go(true);
          return {};
        },
      },
    },
  }),
);
