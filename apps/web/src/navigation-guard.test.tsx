import { afterEach, expect, spyOn, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  forgetUnsent,
  heldInMemory,
  keepDraftsIn,
  keepUnsentIn,
  saveDraft,
  setKernelFetch,
  unsentFor,
  useChat,
  useVoiceInput,
} from "@zerolux/chat";
import type { Chat, Recorder, VoiceTargets } from "@zerolux/chat";
import { workspaceNavigationGuard } from "./desktop";
import { guardNavigation, navigationBlock } from "./navigation-guard";

const cleanups: (() => void)[] = [];
afterEach(() => {
  cleanups
    .splice(0)
    .reverse()
    .forEach((stop) => stop());
  setKernelFetch();
  saveDraft("fixture-draft", "");
});

function chatFixture() {
  let chat!: Chat;
  function Probe() {
    chat = useChat(false, "https://fixture.example.test");
    return null;
  }
  renderToStaticMarkup(<Probe />);
  return chat;
}

function desktopFixture(chat: Chat) {
  const before = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { zeroluxDesktop: { profileId: "fixture", workspaceId: "fixture" } },
  });
  cleanups.push(() => {
    if (before) Object.defineProperty(globalThis, "window", before);
    else Reflect.deleteProperty(globalThis, "window");
  });
  cleanups.push(workspaceNavigationGuard(chat.canLeave, chat.leaveReason));
  return () => window.zeroluxWorkspaceState!();
}

test("restart refuses a Console input before a render, through failure and retry", async () => {
  // A known UUID lets the fixture exercise the same retry/remove action as the Console.
  const random = spyOn(crypto, "getRandomValues").mockImplementation(
    (array: Uint8Array) => {
      new Uint8Array(array!.buffer).fill(0);
      return array;
    },
  );
  cleanups.push(() => random.mockRestore());
  const id = "00000000-0000-4000-8000-000000000000";
  let answer = Promise.withResolvers<Response>();
  const requests: unknown[] = [];
  setKernelFetch(async (_url, init) => {
    requests.push(JSON.parse(String(init?.body)));
    return answer.promise;
  });
  const chat = chatFixture();
  const state = desktopFixture(chat);
  expect(state().canLeave).toBe(true);
  const sent = chat.input("session", "Keep this", "queue", [
    { data: "AA==", media_type: "image/png" },
  ]);
  expect(state().canLeave).toBe(false);
  answer.resolve(Response.json({ error: "fixture offline" }, { status: 503 }));
  await expect(sent).rejects.toThrow();
  expect(state().canLeave).toBe(false);
  answer = Promise.withResolvers<Response>();
  const retry = chat.retryInput(id);
  expect(state().canLeave).toBe(false);
  answer.resolve(Response.json({}));
  await retry;
  expect(state().canLeave).toBe(true);
  expect(requests).toHaveLength(2);
  expect(requests[1]).toEqual(requests[0]);

  answer = Promise.withResolvers<Response>();
  const failed = chat.input("session", "Discard this");
  answer.resolve(Response.json({ error: "fixture offline" }, { status: 503 }));
  await expect(failed).rejects.toThrow();
  chat.dropInput(id);
  expect(state().canLeave).toBe(true);
});

test("an input its session took and never recorded is kept, to send again the same", async () => {
  const random = spyOn(crypto, "getRandomValues").mockImplementation(
    (array: Uint8Array) => {
      new Uint8Array(array!.buffer).fill(0);
      return array;
    },
  );
  cleanups.push(() => random.mockRestore());
  const id = "00000000-0000-4000-8000-000000000000";
  const requests: unknown[] = [];
  setKernelFetch(async (_url, init) => {
    requests.push(JSON.parse(String(init?.body)));
    return Response.json({});
  });
  const chat = chatFixture();
  const state = desktopFixture(chat);
  const images = [{ data: "AA==", media_type: "image/png" as const }];
  await chat.input("session", "Keep this", "queue", images);
  expect(state().canLeave).toBe(true);
  chat.unrecordedInput({
    id,
    session_id: "session",
    text: "Keep this",
    images,
    mode: "queue",
    after: 0,
    status: "sent",
  });
  expect(state().canLeave).toBe(false);
  await chat.retryInput(id);
  expect(requests).toHaveLength(2);
  expect(requests[1]).toEqual(requests[0]);
  expect(state().canLeave).toBe(true);
});

test("what the kernel did not take is there again when the app opens again, to send the same or let go", async () => {
  const random = spyOn(crypto, "getRandomValues").mockImplementation(
    (array: Uint8Array) => {
      new Uint8Array(array!.buffer).fill(0);
      return array;
    },
  );
  cleanups.push(() => random.mockRestore());
  const id = "00000000-0000-4000-8000-000000000000";
  cleanups.push(() => forgetUnsent(id));
  let online = false;
  const requests: unknown[] = [];
  setKernelFetch(async (_url, init) => {
    requests.push(JSON.parse(String(init?.body)));
    return online
      ? Response.json({})
      : Response.json({ error: "fixture offline" }, { status: 503 });
  });
  const images = [{ data: "AA==", media_type: "image/png" as const }];
  const before = chatFixture();
  await expect(
    before.input("session", "Keep this", "queue", images),
  ).rejects.toThrow();

  // The app is closed and opened again: another page, with nothing of the first in memory.
  const chat = chatFixture();
  const state = desktopFixture(chat);
  const shown = chat.sentInputs("session", [], []);
  expect(shown.map((input) => [input.id, input.status])).toEqual([
    [id, "failed"],
  ]);
  expect(shown[0]!.images).toEqual(images);
  expect(state().canLeave).toBe(false);
  // Sent again, it is the same request, images and all; taken, nothing is kept.
  online = true;
  await chat.retryInput(id);
  expect(requests).toHaveLength(2);
  expect(requests[1]).toEqual(requests[0]);
  expect(state().canLeave).toBe(true);
  expect(unsentFor("https://fixture.example.test")).toEqual([]);
});

test("what a client keeps through its own closing does not hold the app open; an input on its way does", async () => {
  const random = spyOn(crypto, "getRandomValues").mockImplementation(
    (array: Uint8Array) => {
      new Uint8Array(array!.buffer).fill(0);
      return array;
    },
  );
  cleanups.push(() => random.mockRestore());
  const id = "00000000-0000-4000-8000-000000000000";
  // A client with somewhere to keep them; its storage fails at will.
  let broken = false;
  keepUnsentIn([], () => {
    if (broken) throw new Error("no room");
  });
  cleanups.push(() => {
    forgetUnsent(id);
    keepUnsentIn([]);
  });
  let answer = Promise.withResolvers<Response>();
  setKernelFetch(async () => answer.promise);
  const chat = chatFixture();
  const state = desktopFixture(chat);
  // On its way, it is waited for: it is about to arrive, or to fail.
  const sent = chat.input("session", "Keep this");
  expect(state().canLeave).toBe(false);
  answer.resolve(Response.json({ error: "fixture offline" }, { status: 503 }));
  await expect(sent).rejects.toThrow();
  // Not taken, and kept: the app may close, it will be there again.
  expect(state().canLeave).toBe(true);
  expect(unsentFor("https://fixture.example.test").map((i) => i.id)).toEqual([
    id,
  ]);
  // Where the last write did not go through, nothing keeps it: leaving would lose it.
  broken = true;
  answer = Promise.withResolvers<Response>();
  answer.resolve(Response.json({ error: "fixture offline" }, { status: 503 }));
  await expect(chat.retryInput(id)).rejects.toThrow();
  expect(state().canLeave).toBe(false);
  chat.dropInput(id);
});

test("what is being written and could not be saved holds the app until it is saved, sent or cleared", () => {
  // Where the drafts are kept; the browser refuses a write while its storage is full.
  let full = true;
  keepDraftsIn({}, () => {
    if (full) throw new Error("QuotaExceededError");
  });
  cleanups.push(() => keepDraftsIn({}, () => {}));
  const state = desktopFixture(chatFixture());
  expect(state().canLeave).toBe(true);
  saveDraft("fixture-draft", "Words not saved");
  // Closing the window, another workspace or an update would lose them.
  expect(state().canLeave).toBe(false);
  expect(state().reason).toBeDefined();
  // Cleared, nothing is lost.
  saveDraft("fixture-draft", "");
  expect(state().canLeave).toBe(true);
  saveDraft("fixture-draft", "Words not saved");
  expect(state().canLeave).toBe(false);
  // Saved once the storage takes them again.
  full = false;
  saveDraft("fixture-draft", "Words saved");
  expect(state().canLeave).toBe(true);
});

test("view guards aggregate local files and work in progress, keeping saved text", () => {
  // A client that keeps its drafts.
  keepDraftsIn({}, () => {});
  const state = desktopFixture(chatFixture());
  saveDraft("fixture-draft", "Retained text");
  let files = true,
    uploading = true;
  const removeFiles = guardNavigation(() =>
    files ? "Attached files" : undefined,
  );
  const finishUpload = guardNavigation(() =>
    uploading ? "Uploading files" : undefined,
  );
  cleanups.push(removeFiles, finishUpload);
  expect(state().canLeave).toBe(false);
  files = false;
  expect(state().reason).toBe("Uploading files");
  uploading = false;
  expect(state()).toEqual({
    canLeave: true,
    reason: undefined,
    drafts: { "fixture-draft": "Retained text" },
  });
  uploading = true;
  finishUpload();
  expect(navigationBlock()).toBeUndefined();
  expect(state().canLeave).toBe(true);
});

function voiceFixture(recorder: Recorder, targets: VoiceTargets) {
  let speech!: ReturnType<typeof useVoiceInput>;
  function Probe() {
    speech = useVoiceInput(recorder, targets, "https://fixture.example.test");
    return null;
  }
  renderToStaticMarkup(<Probe />);
  return speech;
}

test("voice blocks restart from microphone startup through saving and sending without transcription", async () => {
  const started = Promise.withResolvers<void>();
  const kept = Promise.withResolvers<{ id: string; name: string }>();
  const sent = Promise.withResolvers<void>();
  const speech = voiceFixture(
    {
      start: () => started.promise,
      stop: async () => new Blob(["fixture"]),
      cancel: () => {},
    },
    {
      transcription: false,
      write: () => {},
      keep: () => kept.promise,
      send: () => sent.promise,
    },
  );
  const state = desktopFixture(chatFixture());
  const removeComposer = guardNavigation(() =>
    speech.pending()
      ? "Voice input is still recording or processing."
      : undefined,
  );
  cleanups.push(removeComposer);
  const opening = speech.start("message");
  expect(state().canLeave).toBe(false);
  started.resolve();
  await opening;
  const processing = speech.finish();
  // Opening another chat removes its composer, but the upload must still finish.
  removeComposer();
  expect(state().canLeave).toBe(false);
  kept.resolve({ id: "audio", name: "voice.webm" });
  await Promise.resolve();
  expect(state().canLeave).toBe(false);
  sent.resolve();
  await processing;
  expect(state().canLeave).toBe(true);
  await speech.start("message");
  speech.discard();
  expect(state().canLeave).toBe(true);
});

test("a refused microphone leaves the draft alone and does not start the voice engine; the next press can dictate", async () => {
  const access = Promise.withResolvers<void>();
  const actions: string[] = [];
  let draft = "fixture draft";
  let opens = 0;
  let stops = 0;
  setKernelFetch(async (url) => {
    actions.push(new URL(url).pathname.split("/").pop()!);
    return Response.json({ result: { text: "fixture words" } });
  });
  const speech = voiceFixture(
    {
      start: async () => {
        if (++opens === 1) await access.promise;
      },
      stop: async () => {
        stops++;
        return new Blob(["fixture audio"]);
      },
      cancel: () => {},
    },
    {
      transcription: true,
      write: (words) => {
        draft += ` ${words}`;
      },
      send: async () => {
        throw new Error("unexpected send");
      },
    },
  );
  const initial = draft;
  const opening = speech.start("dictation");
  await speech.finish(); // The pointer was released while opening the microphone.
  access.reject(new DOMException("", "NotAllowedError"));
  await opening;
  expect(speech.pending()).toBe(false);
  expect(actions).toEqual([]);
  expect(stops).toBe(0);
  expect(draft).toBe(initial);
  await speech.start("dictation");
  await speech.finish();
  expect(actions).toEqual(["prepare", "transcribe"]);
  expect(stops).toBe(1);
  expect(draft).toBe(`${initial} fixture words`);
});

test("voice stays protected while transcribing, then releases on success, or on an error once a recording is kept", async () => {
  let response = Promise.withResolvers<Response>();
  setKernelFetch(async (url) =>
    url.endsWith("/prepare") ? Response.json({ result: {} }) : response.promise,
  );
  const written: string[] = [];
  const speech = voiceFixture(
    {
      start: async () => {},
      stop: async () => new Blob(["fixture"]),
      cancel: () => {},
    },
    {
      transcription: true,
      write: (text) => written.push(text),
      send: async () => {},
    },
  );
  await speech.start("dictation");
  const transcribing = speech.finish();
  expect(speech.pending()).toBe(true);
  response.resolve(Response.json({ result: { text: "Saved words" } }));
  await transcribing;
  expect(written).toEqual(["Saved words"]);
  expect(speech.pending()).toBe(false);
  response = Promise.withResolvers<Response>();
  await speech.start("dictation");
  const failed = speech.finish();
  response.resolve(
    Response.json({ error: "fixture unavailable" }, { status: 503 }),
  );
  await failed;
  // The recording that failed is held by this view alone: leaving would lose it.
  expect(speech.pending()).toBe(true);
  // Where the client keeps it, nothing holds the view.
  const kept = voiceFixture(
    {
      start: async () => {},
      stop: async () => new Blob(["fixture"]),
      cancel: () => {},
    },
    {
      transcription: true,
      write: () => {},
      send: async () => {},
      hold: heldInMemory(),
    },
  );
  response = Promise.withResolvers<Response>();
  await kept.start("dictation");
  const refused = kept.finish();
  response.resolve(
    Response.json({ error: "fixture unavailable" }, { status: 503 }),
  );
  await refused;
  expect(kept.pending()).toBe(false);
});
