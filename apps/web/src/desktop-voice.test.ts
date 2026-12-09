import { expect, test } from "bun:test";
import { MicrophoneAccessBlocked } from "@zerolux/chat";
import type { VoiceLine } from "@zerolux/chat";
import {
  answerMicrophone,
  fromBase64,
  hearHost,
  pillMicrophone,
  toBase64,
} from "./desktop-voice";

const wait = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

/** A microphone that records nothing real: its audio and loudness are the test's. */
function fakeMicrophone(audio = new Blob([new Uint8Array([1, 2, 250, 0])])) {
  const calls: string[] = [];
  return {
    calls,
    fail: undefined as unknown,
    loud: -30,
    async start() {
      calls.push("start");
      if (this.fail) throw this.fail;
    },
    async stop() {
      calls.push("stop");
      return audio;
    },
    cancel() {
      calls.push("cancel");
    },
    level() {
      return this.loud;
    },
  };
}

/** The line's window and the pill, joined as the host joins them. */
function joined(microphone = fakeMicrophone(), wait = 1000) {
  const asked: string[] = [];
  let answer: ReturnType<typeof answerMicrophone>;
  const line = pillMicrophone(async (message) => {
    if (message.kind !== "mic") return {};
    asked.push(message.action);
    void answer(message);
    return {};
  }, wait);
  answer = answerMicrophone(
    microphone,
    async (message) => line.hear(message),
    5,
  );
  return { line, microphone, asked };
}

test("a recording made in the pill reaches the line's window whole, with how loud it heard", async () => {
  const { line, microphone, asked } = joined();
  await line.start();
  await wait(20);
  expect(line.level()).toBe(-30);
  microphone.loud = -12;
  await wait(20);
  expect(line.level()).toBe(-12);
  const audio = await line.stop();
  expect(asked).toEqual(["start", "stop"]);
  expect([...new Uint8Array(await audio!.arrayBuffer())]).toEqual([
    1, 2, 250, 0,
  ]);
  // Ended, nothing more is heard of it.
  microphone.loud = -3;
  await wait(20);
  expect(line.level()).toBe(-160);
});

test("a microphone the system blocks in the pill is blocked for the line, and nothing records", async () => {
  const microphone = fakeMicrophone();
  microphone.fail = new MicrophoneAccessBlocked();
  const { line } = joined(microphone);
  await expect(line.start()).rejects.toBeInstanceOf(MicrophoneAccessBlocked);
  await wait();
  expect(microphone.calls).toEqual(["start"]);
});

test("a pill that never answers is given up on and told to drop what it may record", async () => {
  const sent: string[] = [];
  const line = pillMicrophone(async (message) => {
    if (message.kind === "mic") sent.push(message.action);
    return {};
  }, 20);
  await expect(line.start()).rejects.toBeInstanceOf(Error);
  await wait();
  expect(sent).toEqual(["start", "cancel"]);
});

test("a recording dropped in the line is dropped in the pill", async () => {
  const { line, microphone, asked } = joined();
  await line.start();
  line.cancel();
  await wait(20);
  expect(asked).toEqual(["start", "cancel"]);
  expect(microphone.calls).toEqual(["start", "cancel"]);
  expect(line.level()).toBe(-160);
});

test("bytes cross the host as text and come back the same", async () => {
  const bytes = Uint8Array.from({ length: 70_000 }, (_, at) => at % 256);
  const back = fromBase64(await toBase64(new Blob([bytes])), "audio/webm");
  expect(back.type).toBe("audio/webm");
  expect(new Uint8Array(await back.arrayBuffer())).toEqual(bytes);
});

test("what the key held in any app and the pill ask is done by the line", () => {
  const done: unknown[] = [];
  let handsFree = false;
  const line = {
    press: () => done.push("press"),
    release: () => done.push("release"),
    skip: () => done.push("skip"),
    silence: () => done.push("silence"),
    resume: () => done.push("resume"),
    setHandsFree: (next: boolean) => {
      handsFree = next;
      done.push(["handsFree", next]);
    },
    setOn: (on: boolean) => done.push(["on", on]),
    getSnapshot: () => ({ handsFree }),
  } as unknown as VoiceLine;
  for (const action of [
    "press",
    "release",
    "skip",
    "silence",
    "resume",
    "handsFree",
    "handsFree",
    "off",
  ] as const)
    hearHost({ kind: "act", action }, line);
  expect(done).toEqual([
    "press",
    "release",
    "skip",
    "silence",
    "resume",
    ["handsFree", true],
    ["handsFree", false],
    ["on", false],
  ]);
});
