import {
  defineExtension,
  serve,
} from "../../../../../../packages/extension-sdk/src/index.ts";

/** What every phrase is heard as. */
const HEARD = "Words heard in the meeting.";
const RATE = 24_000;

/** A sentence said: a tone of 0.8 s rising and falling as syllables do, as a 16-bit mono
 * WAV in base64. */
function tone(): string {
  const samples = RATE * 0.8;
  const file = new DataView(new ArrayBuffer(44 + samples * 2));
  const text = (at: number, value: string) =>
    [...value].forEach((c, i) => file.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF");
  file.setUint32(4, 36 + samples * 2, true);
  text(8, "WAVEfmt ");
  file.setUint32(16, 16, true);
  file.setUint16(20, 1, true);
  file.setUint16(22, 1, true);
  file.setUint32(24, RATE, true);
  file.setUint32(28, RATE * 2, true);
  file.setUint16(32, 2, true);
  file.setUint16(34, 16, true);
  text(36, "data");
  file.setUint32(40, samples * 2, true);
  for (let i = 0; i < samples; i++)
    file.setInt16(
      44 + i * 2,
      Math.round(
        12000 *
          Math.abs(Math.sin((Math.PI * 4 * i) / RATE)) *
          Math.sin((2 * Math.PI * 440 * i) / RATE),
      ),
      true,
    );
  return Buffer.from(file.buffer).toString("base64");
}

const said = (language: string) => ({
  audio: tone(),
  type: "audio/wav",
  language,
  seconds: 0.8,
});

await serve(
  defineExtension({
    actions: {
      transcribe: {
        title: "Transcribe",
        description: "Recording to text",
        input: {
          type: "object",
          required: ["audio"],
          properties: { audio: { type: "string" } },
        },
        async run() {
          return { text: HEARD, language: "en", seconds: 1 };
        },
      },
      sentences: {
        title: "Sentences",
        description: "Text split into sentences",
        input: {
          type: "object",
          required: ["text"],
          properties: { text: { type: "string" } },
        },
        async run(input: { text: string }) {
          return {
            sentences: input.text
              .split(/(?<=[.!?])\s+/)
              .filter((s) => s.trim()),
          };
        },
      },
      voices: {
        title: "Voices",
        description: "Agents with a voice",
        async run(_input, context) {
          const voiced: string[] = JSON.parse(
            (await context.values.get("voiced")) ?? "[]",
          );
          return {
            voices: voiced.map((actor_id) => ({ actor_id, language: "en" })),
            defaults: { it: true, en: true },
          };
        },
      },
      give: {
        title: "Give a voice",
        description: "The agent has a voice of its own",
        effects: "write",
        input: {
          type: "object",
          required: ["actor_id"],
          properties: { actor_id: { type: "string" } },
        },
        async run(input: { actor_id: string }, context) {
          const voiced: string[] = JSON.parse(
            (await context.values.get("voiced")) ?? "[]",
          );
          await context.values.set(
            "voiced",
            JSON.stringify([...voiced, input.actor_id]),
          );
          return {};
        },
      },
      speak: {
        title: "Speak",
        description: "Text in an agent's voice",
        input: {
          type: "object",
          required: ["actor_id", "text"],
          properties: {
            actor_id: { type: "string" },
            text: { type: "string" },
            language: { type: "string" },
          },
        },
        async run(input: { language?: string }) {
          return said(input.language ?? "en");
        },
      },
      speak_default: {
        title: "Speak",
        description: "Text in the standard voice",
        input: {
          type: "object",
          required: ["text", "language"],
          properties: {
            text: { type: "string" },
            language: { type: "string" },
          },
        },
        async run(input: { language: string }) {
          return said(input.language);
        },
      },
    },
  }),
);
