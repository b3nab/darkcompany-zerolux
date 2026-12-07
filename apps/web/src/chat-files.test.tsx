import { afterAll, afterEach, expect, test } from "bun:test";
import { act } from "react";
import { Window } from "happy-dom";
import type { Chat, Conversation } from "@zerolux/chat";

// `bun run test` uses --parallel: every file has its own globals and module registry.
const browser = new Window({ url: "https://fixture.example.test" });
const globals = {
  window: browser,
  document: browser.document,
  navigator: browser.navigator,
  Node: browser.Node,
  Element: browser.Element,
  HTMLElement: browser.HTMLElement,
  HTMLInputElement: browser.HTMLInputElement,
  HTMLTextAreaElement: browser.HTMLTextAreaElement,
  HTMLButtonElement: browser.HTMLButtonElement,
  HTMLIFrameElement: browser.HTMLIFrameElement,
  Event: browser.Event,
  KeyboardEvent: browser.KeyboardEvent,
  MutationObserver: browser.MutationObserver,
  getComputedStyle: browser.getComputedStyle.bind(browser),
  matchMedia: browser.matchMedia.bind(browser),
  IS_REACT_ACT_ENVIRONMENT: true,
};
const previous = Object.keys(globals).map(
  (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const,
);
for (const [key, value] of Object.entries(globals))
  Object.defineProperty(globalThis, key, {
    configurable: true,
    writable: true,
    value,
  });

const { createRoot } = await import("react-dom/client");
const { ChatComposer } = await import("./ChatView");
let root: ReturnType<typeof createRoot> | undefined;

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
});
afterAll(async () => {
  await browser.happyDOM.abort();
  for (const [key, descriptor] of previous)
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
});

const conversation = {
  id: "c-general",
  kind: "group",
  title: "General",
  members: [],
} as unknown as Conversation;

test("files attached to a message not sent yet are kept with it, there again when the chat is opened again, and gone once the message has gone", async () => {
  // Where this browser keeps them: read when the chat opens, written at each change.
  let saved: File[] = [];
  const kept = {
    load: async () => saved,
    save(files: File[]) {
      saved = files;
    },
  };
  const uploaded: string[][] = [];
  const messages: string[] = [];
  const chat = {
    send: async (_: Conversation, draft: { text: string }) => {
      messages.push(draft.text);
    },
  } as unknown as Chat;
  const storage = {
    available: true,
    error: "",
    upload: async (files: File[]) => {
      uploaded.push(files.map((file) => file.name));
      return files.map((file) => ({ id: `id-${file.name}`, name: file.name }));
    },
  };
  const open = async () => {
    root = createRoot(document.body.appendChild(document.createElement("div")));
    await act(async () =>
      root!.render(
        <ChatComposer
          chat={chat}
          conversation={conversation}
          agents={[]}
          busy={false}
          perform={async (work) => {
            await work();
            return true;
          }}
          storage={storage as never}
          transcription={false}
          sent={() => {}}
          kept={kept}
        />,
      ),
    );
    // What was kept is read, then shown.
    await act(async () => {});
  };
  const close = async () => {
    await act(async () => root!.unmount());
    root = undefined;
    document.body.replaceChildren();
  };
  const attached = () =>
    [...document.querySelectorAll('button[aria-label^="Remove "]')].map(
      (button) => button.getAttribute("aria-label")!.slice("Remove ".length),
    );
  const names = () => saved.map((file) => file.name);

  await open();
  expect(attached()).toEqual([]);
  // Two files chosen: an image and a document.
  const input = document.querySelector<HTMLInputElement>("input[type=file]")!;
  Object.defineProperty(input, "files", {
    configurable: true,
    value: [
      new File(["png"], "plan.png", { type: "image/png" }),
      new File(["pdf"], "notes.pdf", { type: "application/pdf" }),
    ],
  });
  await act(async () =>
    input.dispatchEvent(new Event("change", { bubbles: true })),
  );
  expect(attached()).toEqual(["plan.png", "notes.pdf"]);
  expect(names()).toEqual(["plan.png", "notes.pdf"]);
  await close();

  // Opened again, as after a reload or another chat: they are in the card.
  await open();
  expect(attached()).toEqual(["plan.png", "notes.pdf"]);
  // One taken out is no longer kept.
  await act(async () =>
    document
      .querySelector<HTMLButtonElement>('button[aria-label="Remove plan.png"]')!
      .click(),
  );
  expect(names()).toEqual(["notes.pdf"]);

  // Sent: the file goes to Storage, the message carries it, and nothing stays kept.
  await act(async () =>
    document
      .querySelector<HTMLButtonElement>('button[aria-label="Send"]')!
      .click(),
  );
  await act(async () => {});
  expect(uploaded).toEqual([["notes.pdf"]]);
  expect(messages).toHaveLength(1);
  expect(messages[0]).toContain("zerolux:file/id-notes.pdf");
  expect(attached()).toEqual([]);
  expect(names()).toEqual([]);
  await close();

  await open();
  expect(attached()).toEqual([]);
});
