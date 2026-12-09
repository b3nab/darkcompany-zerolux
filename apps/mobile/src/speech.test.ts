import { expect, test } from "bun:test";
import { savedStorage, phoneSpeech } from "./speech";

test("the phone's voice speaks a phrase to its end, and a stop ends it at once", async () => {
  const said: { text: string; language?: string }[] = [];
  let done: (() => void) | undefined;
  let stopped = 0;
  let asked = 0;
  const device = phoneSpeech(
    {
      speak: (text, options) => {
        said.push({ text, language: options?.language });
        done = () => options?.onDone?.();
      },
      stop: async () => void stopped++,
      getAvailableVoicesAsync: async () =>
        asked++ ? [{ language: "it-IT" } as never] : [],
    },
    async () => {},
  );
  // None at first, as an Android engine starting: asked again.
  expect(await device.voices()).toEqual([{ language: "it-IT" }]);
  let heard = false;
  const phrase = device.speak("Pronto.", "it-IT").then(() => (heard = true));
  await Promise.resolve();
  expect(heard).toBe(false);
  done!();
  await phrase;
  expect(said).toEqual([{ text: "Pronto.", language: "it-IT" }]);
  const cut = device.speak("Ancora.", "it-IT");
  device.cancel();
  await cut;
  expect(stopped).toBe(1);
});

test("the phone is made to play aloud before each phrase, and one stopped meanwhile is never said", async () => {
  const order: string[] = [];
  let ready: (() => void) | undefined;
  const device = phoneSpeech(
    {
      speak: (text, options) => {
        order.push(`say ${text}`);
        options?.onDone?.();
      },
      stop: async () => {},
      getAvailableVoicesAsync: async () => [],
    },
    async () => {},
    () =>
      new Promise<void>((resolve) => {
        order.push("aloud");
        ready = resolve;
      }),
  );
  const said = device.speak("Pronto.", "it-IT");
  expect(order).toEqual(["aloud"]);
  ready!();
  await said;
  expect(order).toEqual(["aloud", "say Pronto."]);
  // Stopped while the phone was being made to play aloud: it ends, and nothing is said.
  const cut = device.speak("Ancora.", "it-IT");
  device.cancel();
  await cut;
  ready!();
  await Promise.resolve();
  await Promise.resolve();
  expect(order).toEqual(["aloud", "say Pronto.", "aloud"]);
});

test("choices are read from the saved file once and written whole on each change", async () => {
  let reads = 0;
  const written: Record<string, string>[] = [];
  const storage = savedStorage(
    async () => {
      reads++;
      return { a: "off" };
    },
    (all) => written.push({ ...all }),
  );
  expect(await storage.getItem("a")).toBe("off");
  expect(await storage.getItem("b")).toBeNull();
  await storage.setItem("b", "everything");
  expect(reads).toBe(1);
  expect(written).toEqual([{ a: "off", b: "everything" }]);
});
